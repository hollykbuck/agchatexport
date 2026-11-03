import os
import glob
import json
import argparse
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
                
                msg = {'idx': idx, 'type': step_type}
                
                if step.HasField('user_message'):
                    content = step.user_message.text_content_2 or (
                        step.user_message.nested_content_3.raw_text if step.user_message.HasField('nested_content_3') else ""
                    )
                    msg['role'] = 'USER'
                    msg['content'] = content
                    messages.append(msg)
                    
                elif step.HasField('assistant_message'):
                    msg['role'] = 'ASSISTANT'
                    content = step.assistant_message.text_content or step.assistant_message.text_content_alt or ""
                    if step.assistant_message.thought:
                        msg['thought'] = step.assistant_message.thought
                    
                    if step.assistant_message.HasField('tool_directive'):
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
                    content = ""
                    if te.HasField('result'):
                        content = te.result.content
                        if not content and te.result.HasField('info'):
                            content = te.result.info.status_desc
                        if not content and te.result.file_path:
                            content = f"(Saved to {te.result.file_path})"
                    msg['content'] = content
                    messages.append(msg)

                elif step.HasField('tool_output'):
                    msg['role'] = 'OBSERVATION'
                    msg['content'] = step.tool_output.content
                    msg['key'] = step.tool_output.key
                    messages.append(msg)

                elif step.HasField('system_notification'):
                    msg['role'] = 'SYSTEM'
                    msg['content'] = step.system_notification.message
                    msg['notification_type'] = step.system_notification.notification_type
                    messages.append(msg)
    return messages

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
        
    messages = await get_messages(db_path)
    artifacts = get_artifacts(brain_dir, db_uuid)
    path = await get_workspace_path(db_path)
    
    return web.json_response({
        "db_name": db_name,
        "db_uuid": db_uuid,
        "messages": messages,
        "artifacts": artifacts,
        "path": path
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
