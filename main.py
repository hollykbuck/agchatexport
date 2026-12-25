import os
import glob
import json
import argparse
import urllib.parse
from aiohttp import web
import aiohttp_cors
import aiosqlite
from agchatexport import agent_steps_pb2

def calculate_stats(step, raw_payload):
    total_len = len(raw_payload)
    recognized_len = step.ByteSize()
    unparsed_len = max(0, total_len - recognized_len)
    unparsed_pct = (unparsed_len / total_len) * 100 if total_len > 0 else 0
    return total_len, recognized_len, unparsed_len, unparsed_pct

async def get_messages(db_path):
    messages = []
    async with aiosqlite.connect(db_path) as db:
        async with db.execute('SELECT idx, step_type, step_payload FROM steps ORDER BY idx') as cursor:
            async for idx, step_type, payload in cursor:
                step = agent_steps_pb2.Step()
                try:
                    step.ParseFromString(payload)
                except Exception:
                    continue
                try:
                    wire_fields = decode_wire_fields(payload)
                except Exception:
                    wire_fields = []
                
                msg = {'idx': idx, 'type': step_type}
                
                if step.HasField('user_message'):
                    content = step.user_message.text_content_2 or (
                        step.user_message.nested_content_3.raw_text if step.user_message.HasField('nested_content_3') else ""
                    )
                    if not content:
                        content = extract_user_command(wire_fields)
                    msg['role'] = 'USER'
                    msg['content'] = content
                    messages.append(msg)
                    
                elif step.HasField('assistant_message'):
                    msg['role'] = 'ASSISTANT'
                    content = step.assistant_message.text_content or step.assistant_message.text_content_alt or ""
                    if step.assistant_message.thought:
                        msg['thought'] = step.assistant_message.thought

                    has_tool_call = step.assistant_message.HasField('tool_directive')
                    if not content and not msg.get('thought') and not has_tool_call:
                        continue
                    
                    if has_tool_call:
                        td = step.assistant_message.tool_directive
                        tool_call = {
                            "tool_name": td.tool_name,
                            "args": {}
                        }
                        try:
                            tool_call["args"] = json.loads(td.args_json)
                        except:
                            tool_call["args_raw"] = td.args_json
                        msg['tool_call'] = tool_call
                    
                    msg['content'] = content
                    messages.append(msg)
                        
                elif step.HasField('tool_execution'):
                    msg['role'] = 'OBSERVATION'
                    te = step.tool_execution
                    metadata = step.metadata if step.HasField('metadata') else None
                    content, key = extract_tool_output_v2(wire_bytes(wire_fields, 140), metadata)
                    if not content and te.HasField('result'):
                        content = te.result.content
                        if not content and te.result.HasField('info'):
                            content = te.result.info.status_desc
                        if not content and te.result.file_path:
                            content = f"(Saved to {te.result.file_path})"
                    if not content:
                        continue
                    msg['content'] = content
                    if key:
                        msg['key'] = key
                    messages.append(msg)

                elif step.HasField('tool_output'):
                    msg['role'] = 'OBSERVATION'
                    msg['content'] = step.tool_output.content
                    msg['key'] = step.tool_output.key
                    messages.append(msg)

                elif step.HasField('system_notification'):
                    msg['role'] = 'SYSTEM'
                    content, kind = extract_task_event(wire_bytes(wire_fields, 114))
                    if not content:
                        content = step.system_notification.message
                    if not kind:
                        kind = step.system_notification.notification_type
                    if not content:
                        continue
                    msg['content'] = content
                    if kind:
                        msg['notification_type'] = kind
                    messages.append(msg)

                elif (api_error := wire_bytes(wire_fields, 24)):
                    content = extract_api_error(api_error)
                    if not content:
                        continue
                    msg['role'] = 'ERROR'
                    msg['content'] = content
                    messages.append(msg)

                elif (summary := wire_bytes(wire_fields, 30)):
                    content, title = extract_step_summary(summary)
                    if not content:
                        continue
                    msg['role'] = 'SYSTEM'
                    msg['content'] = content
                    if title:
                        msg['key'] = title
                    messages.append(msg)
    return messages

def decode_wire_varint(data, offset):
    value = 0
    shift = 0
    while shift < 64 and offset < len(data):
        current = data[offset]
        offset += 1
        value |= (current & 0x7f) << shift
        if not current & 0x80:
            return value, offset
        shift += 7
    raise ValueError("invalid protobuf varint")

def decode_wire_fields(data):
    fields = []
    offset = 0
    while offset < len(data):
        tag, offset = decode_wire_varint(data, offset)
        if not tag:
            raise ValueError("invalid protobuf tag")
        number = tag >> 3
        wire_type = tag & 0x7
        if wire_type == 0:
            value, offset = decode_wire_varint(data, offset)
        elif wire_type == 1:
            if offset + 8 > len(data):
                raise ValueError("truncated fixed64 field")
            value = data[offset:offset + 8]
            offset += 8
        elif wire_type == 2:
            length, offset = decode_wire_varint(data, offset)
            if length > len(data) - offset:
                raise ValueError("invalid length-delimited field")
            value = data[offset:offset + length]
            offset += length
        elif wire_type == 5:
            if offset + 4 > len(data):
                raise ValueError("truncated fixed32 field")
            value = data[offset:offset + 4]
            offset += 4
        else:
            raise ValueError(f"unsupported protobuf wire type {wire_type}")
        fields.append((number, wire_type, value))
    return fields

def wire_bytes(fields, number):
    for field_number, wire_type, value in fields:
        if field_number == number and wire_type == 2:
            return value
    return None

def wire_bytes_all(fields, number):
    return [
        value for field_number, wire_type, value in fields
        if field_number == number and wire_type == 2
    ]

def wire_varint(fields, number):
    for field_number, wire_type, value in fields:
        if field_number == number and wire_type == 0:
            return value
    return None

def wire_text(data):
    if not data:
        return ""
    return data.decode('utf-8', errors='replace').strip()

def likely_text(data):
    if not data:
        return ""
    try:
        text = data.decode('utf-8').strip()
    except UnicodeDecodeError:
        return ""
    for char in text:
        codepoint = ord(char)
        if codepoint == 0 or (codepoint < 32 and char not in '\n\r\t') or codepoint == 127:
            return ""
    return text

def markdown_code_block(language, content):
    content = content.rstrip('\r\n')
    fence = "```"
    while fence in content:
        fence += "`"
    return f"{fence}{language}\n{content}\n{fence}"

def property_value(properties, key):
    key = key.lower()
    for current_key, value in properties.items():
        if current_key.lower() == key:
            return value
    return ""

def parse_tool_properties(data):
    try:
        fields = decode_wire_fields(data)
    except Exception:
        return {}
    properties = {}
    for raw_property in wire_bytes_all(fields, 1):
        try:
            property_fields = decode_wire_fields(raw_property)
        except Exception:
            continue
        key = wire_text(wire_bytes(property_fields, 1))
        value = wire_text(wire_bytes(property_fields, 2))
        if key and value:
            properties[key] = value
    return properties

def file_reference_from_field(data):
    text = likely_text(data)
    if text:
        return text
    try:
        fields = decode_wire_fields(data)
    except Exception:
        return ""
    return likely_text(wire_bytes(fields, 1))

def display_items(data):
    text = likely_text(data)
    if text:
        return [text]
    try:
        fields = decode_wire_fields(data)
    except Exception:
        return []
    items = []
    for field_number, wire_type, value in fields:
        if wire_type != 2:
            continue
        if field_number == 1:
            text = likely_text(value)
            if text:
                items.append(text)
        elif field_number in (2, 4):
            text = file_reference_from_field(value)
            if text:
                items.append(text)
    return items

def parse_tool_display_body(data):
    text = likely_text(data)
    if text:
        return {'text': text}
    try:
        fields = decode_wire_fields(data)
    except Exception:
        return {}

    body = {'text': '', 'command': '', 'working_dir': '', 'output': '', 'exit_code': None, 'is_execution': False}
    for field_number, wire_type, value in fields:
        if wire_type != 2:
            continue
        if field_number == 1:
            text = likely_text(value)
            if text:
                body['text'] = f"{body['text']}\n\n{text}".strip()
        elif field_number == 3:
            try:
                execution_fields = decode_wire_fields(value)
            except Exception:
                continue
            body['command'] = wire_text(wire_bytes(execution_fields, 1))
            body['working_dir'] = wire_text(wire_bytes(execution_fields, 2))
            body['exit_code'] = wire_varint(execution_fields, 3)
            body['output'] = wire_text(wire_bytes(execution_fields, 4))
            body['is_execution'] = bool(
                body['command'] or body['working_dir'] or body['output'] or body['exit_code'] is not None
            )
    return body

def parse_tool_display(data):
    try:
        fields = decode_wire_fields(data)
    except Exception:
        return {'status': '', 'tool': '', 'category': '', 'items': [], 'body': {'text': likely_text(data)}}

    display = {'status': '', 'tool': '', 'category': '', 'items': [], 'body': {}}
    for field_number, wire_type, value in fields:
        if wire_type != 2:
            continue
        if field_number in (1, 2):
            text = likely_text(value)
            if text:
                display['items'].append(text)
        elif field_number == 5:
            display['status'] = likely_text(value)
        elif field_number == 6:
            display['tool'] = likely_text(value)
        elif field_number == 7:
            display['category'] = likely_text(value)
        elif field_number == 9:
            display['items'].extend(display_items(value))
        elif field_number == 10:
            display['body'] = parse_tool_display_body(value)
    return display

def tool_display_header(display):
    return " - ".join(part for part in (display.get('status'), display.get('tool')) if part)

def format_tool_display(display):
    sections = []
    header = tool_display_header(display)
    if header:
        sections.append(f"**{header}**")
    if display.get('items'):
        sections.append("\n".join(f"- {item}" for item in display['items']))

    body = display.get('body') or {}
    if body.get('text'):
        sections.append(body['text'])
    if body.get('is_execution'):
        execution = []
        if body.get('command'):
            execution.append("**Command**\n\n" + markdown_code_block('sh', body['command']))
        metadata = []
        if body.get('working_dir'):
            metadata.append(f"- **Directory:** `{body['working_dir']}`")
        if body.get('exit_code') is not None:
            metadata.append(f"- **Exit code:** {body['exit_code']}")
        if metadata:
            execution.append("\n".join(metadata))
        if body.get('output'):
            execution.append("**Output**\n\n" + markdown_code_block('text', body['output']))
        sections.append("\n\n".join(execution))
    return "\n\n".join(sections)

def format_direct_tool_output(display, direct):
    body = display.get('body') or {}
    if body.get('is_execution') and body.get('output'):
        return format_tool_display(display)

    sections = []
    header = tool_display_header(display)
    if header:
        sections.append(f"**{header}**")
    if display.get('items'):
        sections.append("\n".join(f"- {item}" for item in display['items']))
    if display.get('tool') == 'terminal' or display.get('category') == 'terminal':
        sections.append(markdown_code_block('text', direct))
    else:
        sections.append(direct)
    return "\n\n".join(sections)

def extract_tool_output_v2(data, metadata=None):
    try:
        fields = decode_wire_fields(data)
    except Exception:
        return wire_text(data), ""

    properties = parse_tool_properties(data)
    key = property_value(properties, 'toolSummary')
    if not key and metadata is not None:
        key = metadata.tool_summary
        if not key and metadata.HasField('tool_call'):
            key = metadata.tool_call.tool_name

    content = []
    for raw_result in wire_bytes_all(fields, 2):
        try:
            result_fields = decode_wire_fields(raw_result)
        except Exception:
            continue
        display_data = wire_bytes(result_fields, 3)
        display = parse_tool_display(display_data) if display_data else {}
        direct = wire_text(wire_bytes(result_fields, 1))
        if direct:
            content.append(format_direct_tool_output(display, direct))
        elif display:
            formatted = format_tool_display(display)
            if formatted:
                content.append(formatted)
    if not content:
        command_line = property_value(properties, 'CommandLine')
        if command_line:
            content.append(markdown_code_block('sh', command_line))
    return "\n\n".join(content), key

def extract_api_error(data):
    try:
        fields = decode_wire_fields(data)
    except Exception:
        return wire_text(data)
    detail = wire_bytes(fields, 3)
    if detail:
        try:
            detail_fields = decode_wire_fields(detail)
        except Exception:
            detail_fields = []
        message = wire_text(wire_bytes(detail_fields, 2))
        if message:
            return message
    return ""

def extract_step_summary(data):
    try:
        fields = decode_wire_fields(data)
    except Exception:
        return "", ""
    title = wire_text(wire_bytes(fields, 4))
    summary = wire_text(wire_bytes(fields, 5))
    if summary:
        return summary, title
    content = wire_text(wire_bytes(fields, 19))
    if not title:
        return content, ""
    if not content:
        return title, ""
    return f"{title}\n\n{content}", title

def extract_task_event(data):
    try:
        fields = decode_wire_fields(data)
    except Exception:
        return "", ""
    kind = wire_text(wire_bytes(fields, 3))
    notification = wire_bytes(fields, 2)
    if notification:
        try:
            notification_fields = decode_wire_fields(notification)
        except Exception:
            notification_fields = []
        title = wire_text(wire_bytes(notification_fields, 1))
        body = wire_text(wire_bytes(notification_fields, 2))
        if title and body:
            return f"{title}\n\n{body}", kind
        if body:
            return body, kind
        if title:
            return title, kind
    raw = wire_text(wire_bytes(fields, 1))
    if raw:
        return raw, kind
    return "", kind

def extract_user_command(fields):
    user_data = wire_bytes(fields, 19)
    if not user_data:
        return ""
    try:
        user_fields = decode_wire_fields(user_data)
    except Exception:
        return ""
    for raw_nested in wire_bytes_all(user_fields, 3):
        try:
            nested_fields = decode_wire_fields(raw_nested)
        except Exception:
            continue
        for raw_command in wire_bytes_all(nested_fields, 2):
            try:
                command_fields = decode_wire_fields(raw_command)
            except Exception:
                continue
            for raw_command_entry in wire_bytes_all(command_fields, 27):
                try:
                    entry_fields = decode_wire_fields(raw_command_entry)
                except Exception:
                    continue
                for raw_command_value in wire_bytes_all(entry_fields, 1):
                    try:
                        value_fields = decode_wire_fields(raw_command_value)
                    except Exception:
                        continue
                    command = wire_text(wire_bytes(value_fields, 1))
                    if command:
                        return "/" + command.lstrip('/')
    return ""

_message_cache = {}

async def get_messages_cached(db_path):
    stat = os.stat(db_path)
    key = (os.path.abspath(db_path), stat.st_mtime_ns, stat.st_size)
    cached = _message_cache.get(key)
    if cached is not None:
        return cached

    messages = await get_messages(db_path)
    _message_cache.clear()
    _message_cache[key] = messages
    return messages

def count_roles(messages):
    counts = {
        "ALL": len(messages),
        "USER": 0,
        "ASSISTANT": 0,
        "OBSERVATION": 0,
        "SYSTEM": 0,
        "ERROR": 0,
    }
    for message in messages:
        role = message.get("role")
        if role in counts:
            counts[role] += 1
    return counts

def message_matches(message, query):
    idx = str(message.get("idx", ""))
    if query in (idx, f"#{idx}", f"step {idx}"):
        return True
    for field in ("content", "thought", "key", "notification_type"):
        value = message.get(field)
        if value and query in value.lower():
            return True
    tool_call = message.get("tool_call")
    if tool_call:
        tool_name = tool_call.get("tool_name", "")
        if query in tool_name.lower():
            return True
        args = tool_call.get("args")
        if args is not None:
            try:
                if query in json.dumps(args).lower():
                    return True
            except Exception:
                pass
        args_raw = tool_call.get("args_raw", "")
        if query in args_raw.lower():
            return True
    return False

def filter_messages(messages, search, role):
    query = search.strip().lower()
    filtered = []
    for message in messages:
        if role and role != "ALL" and message.get("role") != role:
            continue
        if query and not message_matches(message, query):
            continue
        filtered.append(message)
    return filtered

def get_artifacts(brain_dir, db_uuid):
    brain_path = os.path.join(brain_dir, db_uuid)
    items = []
    if os.path.exists(brain_path):
        for root, dirs, files in os.walk(brain_path):
            for file in files:
                full_path = os.path.join(root, file)
                rel = os.path.relpath(full_path, brain_path)
                if ".system_generated/steps" in rel or ".system_generated/messages" in rel or "chunks/" in rel:
                    continue
                category = "artifact"
                if rel.startswith("scratch/") or rel.startswith("scratch\\"):
                    category = "scratch"
                elif rel.startswith(".system_generated/"):
                    category = "log"
                try:
                    stat = os.stat(full_path)
                    items.append({
                        "path": rel,
                        "name": file,
                        "size": stat.st_size,
                        "mod_time": int(stat.st_mtime),
                        "category": category
                    })
                except Exception:
                    pass
    cat_order = {"artifact": 0, "scratch": 1, "log": 2}
    items.sort(key=lambda x: (cat_order.get(x["category"], 9), -x["mod_time"]))
    return items

def decode_varint_backward(blob, pos):
    if pos <= 0:
        return 0
    end = pos - 1
    start = end
    while start > 0 and (blob[start - 1] & 0x80) != 0:
        start -= 1
    val = 0
    shift = 0
    for idx in range(start, end + 1):
        b = blob[idx]
        val |= (b & 0x7f) << shift
        shift += 7
    return val

def extract_path_from_blob(data):
    if not data:
        return ""
    pos = data.find(b'file:///')
    if pos == -1:
        return ""
    length = decode_varint_backward(data, pos)
    if length <= 0 or pos + length > len(data):
        return ""
    try:
        return data[pos : pos + length].decode('utf-8', errors='ignore')
    except Exception:
        return ""

def file_uri_to_path(uri):
    parsed = urllib.parse.urlparse(uri)
    if parsed.scheme != "file":
        return None
    path = urllib.parse.unquote(parsed.path)
    if parsed.netloc and parsed.netloc != "localhost":
        path = f"//{parsed.netloc}{path}"
    if os.name == "nt" and len(path) >= 3 and path[0] == "/" and path[2] == ":":
        path = path[1:]
    return os.path.abspath(os.path.normpath(path))

async def get_workspace_path(db_path):
    try:
        async with aiosqlite.connect(db_path) as db:
            # Try trajectory_metadata_blob first
            try:
                async with db.execute("SELECT data FROM trajectory_metadata_blob WHERE id='main'") as cursor:
                    row = await cursor.fetchone()
                    if row and row[0]:
                        path = extract_path_from_blob(row[0])
                        if path:
                            return path
            except Exception:
                pass

            # Try executor_metadata
            try:
                async with db.execute("SELECT data FROM executor_metadata ORDER BY idx DESC LIMIT 1") as cursor:
                    row = await cursor.fetchone()
                    if row and row[0]:
                        path = extract_path_from_blob(row[0])
                        if path:
                            return path
            except Exception:
                pass

            # Try steps table metadata
            try:
                async with db.execute("SELECT metadata FROM steps ORDER BY idx DESC") as cursor:
                    async for row in cursor:
                        if row[0]:
                            path = extract_path_from_blob(row[0])
                            if path:
                                return path
            except Exception:
                pass
    except Exception:
        pass
    return ""

async def get_first_user_message(db_path):
    try:
        async with aiosqlite.connect(db_path) as db:
            async with db.execute("SELECT step_payload FROM steps ORDER BY idx") as cursor:
                async for row in cursor:
                    if not row[0]:
                        continue
                    step = agent_steps_pb2.Step()
                    try:
                        step.ParseFromString(row[0])
                    except Exception:
                        continue
                    if step.HasField('user_message'):
                        content = step.user_message.text_content_2 or (
                            step.user_message.nested_content_3.raw_text if step.user_message.HasField('nested_content_3') else ""
                        )
                        if not content:
                            try:
                                content = extract_user_command(decode_wire_fields(row[0]))
                            except Exception:
                                content = ""
                        if content:
                            return content
    except Exception:
        pass
    return ""

async def api_list_chats(request):
    db_dir = request.app['DB_DIR']
    db_files = glob.glob(os.path.join(db_dir, '*.db'))
    
    chats = []
    for f in db_files:
        try:
            stat = os.stat(f)
            mod_time = int(stat.st_mtime)
        except Exception:
            mod_time = 0
            
        path = await get_workspace_path(f)
        first_msg = await get_first_user_message(f)
        
        chats.append({
            "name": os.path.basename(f),
            "path": path,
            "first_message": first_msg,
            "mod_time": mod_time
        })
        
    chats.sort(key=lambda x: x["mod_time"], reverse=True)
    return web.json_response({"chats": chats})

async def api_chat_detail(request):
    db_dir = request.app['DB_DIR']
    brain_dir = request.app['BRAIN_DIR']
    db_name = request.match_info['db_name']
    db_uuid = db_name.replace('.db', '')
    db_path = os.path.join(db_dir, db_name)
    
    if not os.path.exists(db_path):
        return web.json_response({"error": "Database not found"}, status=404)
        
    messages = await get_messages_cached(db_path)
    query = request.rel_url.query
    search = query.get("q", "").strip()
    role = query.get("role", "").strip().upper()
    role_counts = count_roles(messages)
    filtered = filter_messages(messages, search, role)

    visible = filtered
    if query.get("limit") is not None or query.get("offset") is not None:
        try:
            offset = max(0, int(query.get("offset", "0")))
        except ValueError:
            offset = 0
        try:
            limit = max(0, int(query.get("limit", "0")))
        except ValueError:
            limit = 0
        end = offset + limit if limit > 0 else len(filtered)
        visible = filtered[offset:end]

    artifacts = get_artifacts(brain_dir, db_uuid)
    path = await get_workspace_path(db_path)
    
    return web.json_response({
        "db_name": db_name,
        "db_uuid": db_uuid,
        "messages": visible,
        "artifacts": artifacts,
        "path": path,
        "total_messages": len(messages),
        "total": len(filtered),
        "role_counts": role_counts,
    })

async def api_view_artifact(request):
    brain_dir = request.app['BRAIN_DIR']
    db_uuid = request.match_info['db_uuid']
    artifact_path = request.match_info['path']
    full_path = os.path.join(brain_dir, db_uuid, artifact_path)
    
    if not os.path.exists(full_path) or not os.path.isfile(full_path):
        return web.Response(text="Artifact not found", status=404)
        
    try:
        with open(full_path, 'r', encoding='utf-8') as f:
            content = f.read()
        return web.Response(text=content, content_type='text/plain')
    except Exception as e:
        return web.Response(text=f"Error reading artifact: {str(e)}", status=500)

async def api_view_workspace_file(request):
    db_uuid = request.match_info['db_uuid']
    if not db_uuid or db_uuid in (".", "..") or "/" in db_uuid or "\\" in db_uuid:
        return web.Response(text="Invalid conversation ID", status=400)

    db_path = os.path.join(request.app['DB_DIR'], f"{db_uuid}.db")
    workspace_uri = await get_workspace_path(db_path)
    if not workspace_uri:
        return web.Response(text="Workspace not found", status=404)

    root = file_uri_to_path(workspace_uri)
    if not root:
        return web.Response(text="Invalid workspace path", status=500)

    file_uri = request.rel_url.query.get("file")
    relative_path = request.rel_url.query.get("path")
    if not file_uri and not relative_path:
        return web.Response(text="Missing file or path", status=400)

    if file_uri:
        target = file_uri_to_path(file_uri)
        if not target:
            return web.Response(text="Invalid file URL", status=400)
    else:
        relative_path = urllib.parse.unquote(relative_path).replace("\\", "/").lstrip("/")
        target = os.path.abspath(os.path.join(root, relative_path))

    root = os.path.abspath(root)
    try:
        if os.path.commonpath([root, target]) != root:
            return web.Response(text="File is outside the conversation workspace", status=403)
    except ValueError:
        return web.Response(text="Invalid file path", status=400)

    if not os.path.exists(target):
        return web.Response(text="File not found", status=404)
    if os.path.isdir(target):
        relative = os.path.relpath(target, root)
        entries = sorted(os.listdir(target))
        lines = [f"{relative}/", ""]
        lines.extend(f"{name}/" if os.path.isdir(os.path.join(target, name)) else name for name in entries)
        return web.Response(text="\n".join(lines) + "\n", content_type="text/plain")
    return web.FileResponse(target)

def main():
    parser = argparse.ArgumentParser(description='Conversations API')
    parser.add_argument('--db-dir', default=os.path.expanduser("~/.gemini/antigravity-cli/conversations"), help='Directory for conversation databases')
    parser.add_argument('--brain-dir', default=os.path.expanduser('~/.gemini/antigravity-cli/brain'), help='Directory for brain artifacts')
    parser.add_argument('--host', default='localhost', help='Host to bind')
    parser.add_argument('--port', type=int, default=7396, help='Port to bind')
    args = parser.parse_args()

    app = web.Application()
    app['DB_DIR'] = args.db_dir
    app['BRAIN_DIR'] = args.brain_dir
    
    # Configure CORS
    cors = aiohttp_cors.setup(app, defaults={
        "*": aiohttp_cors.ResourceOptions(
            allow_credentials=True,
            expose_headers="*",
            allow_headers="*",
        )
    })

    # Add routes
    chats_resource = cors.add(app.router.add_resource("/api/chats"))
    cors.add(chats_resource.add_route("GET", api_list_chats))

    chat_detail_resource = cors.add(app.router.add_resource("/api/chat/{db_name}"))
    cors.add(chat_detail_resource.add_route("GET", api_chat_detail))

    artifact_resource = cors.add(app.router.add_resource("/api/brain/{db_uuid}/{path:.*}"))
    cors.add(artifact_resource.add_route("GET", api_view_artifact))

    workspace_resource = cors.add(app.router.add_resource("/api/workspace/{db_uuid}"))
    cors.add(workspace_resource.add_route("GET", api_view_workspace_file))

    # Serve static frontend files
    static_dir = os.path.join(os.path.dirname(__file__), "frontend", "out")
    if os.path.exists(static_dir):
        # Serve the single-page application
        app.router.add_static('/_next', os.path.join(static_dir, '_next'))
        
        async def serve_index(request):
            return web.FileResponse(os.path.join(static_dir, 'index.html'))
            
        async def serve_chat(request):
            return web.FileResponse(os.path.join(static_dir, 'chat.html'))

        app.router.add_get('/', serve_index)
        app.router.add_get('/chat', serve_chat)
        app.router.add_static('/', static_dir) # For other assets like favicon.ico

    print(f"Server starting at http://{args.host}:{args.port}")
    web.run_app(app, host=args.host, port=args.port)

if __name__ == '__main__':
    main()
