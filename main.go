package main

import (
	"bytes"
	"database/sql"
	"embed"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/hollykbuck/agchatexport/pb"
	"github.com/rs/cors"
	"google.golang.org/protobuf/proto"
	_ "modernc.org/sqlite"
)

//go:embed all:frontend/out
var embeddedFrontend embed.FS

type Config struct {
	DBDir    string
	BrainDir string
	Host     string
	Port     int
}

var (
	config  Config
	version = "devel"
)

func main() {
	showVersion := flag.Bool("version", false, "Show version information")
	home, _ := os.UserHomeDir()
	flag.StringVar(&config.DBDir, "db-dir", filepath.Join(home, ".gemini/antigravity-cli/conversations"), "Directory for conversation databases")
	flag.StringVar(&config.BrainDir, "brain-dir", filepath.Join(home, ".gemini/antigravity-cli/brain"), "Directory for brain artifacts")
	flag.StringVar(&config.Host, "host", "localhost", "Host to bind")
	flag.IntVar(&config.Port, "port", 7396, "Port to bind")
	flag.Parse()

	if *showVersion {
		fmt.Printf("agchatexport version: %s\n", version)
		if info, ok := debug.ReadBuildInfo(); ok {
			for _, setting := range info.Settings {
				if setting.Key == "vcs.revision" {
					fmt.Printf("Revision: %s\n", setting.Value)
				}
				if setting.Key == "vcs.time" {
					fmt.Printf("VCS Time: %s\n", setting.Value)
				}
				if setting.Key == "vcs.modified" {
					fmt.Printf("VCS Modified: %s\n", setting.Value)
				}
			}
		}
		return
	}

	mux := http.NewServeMux()

	mux.HandleFunc("GET /api/chats", apiListChats)
	mux.HandleFunc("GET /api/chat/{db_name}", apiChatDetail)
	mux.HandleFunc("GET /api/brain/{db_uuid}/{path...}", apiViewArtifact)
	mux.HandleFunc("GET /api/workspace/{db_uuid}", apiViewWorkspaceFile)

	// Serve static files
	frontendFS, err := fs.Sub(embeddedFrontend, "frontend/out")
	if err != nil {
		log.Fatal(err)
	}

	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		// Only handle GET and HEAD for static files
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}

		path := strings.Trim(r.URL.Path, "/")
		if path == "" {
			path = "index.html"
		} else if path == "chat" {
			path = "chat.html"
		}

		// Try to serve the file from embedded FS
		if fi, err := fs.Stat(frontendFS, path); err == nil && !fi.IsDir() {
			http.ServeFileFS(w, r, frontendFS, path)
			return
		}

		if fi, err := fs.Stat(frontendFS, path+".html"); err == nil && !fi.IsDir() {
			http.ServeFileFS(w, r, frontendFS, path+".html")
			return
		}

		// If not found and it's not a file-like path (no extension), serve index.html
		if !strings.Contains(filepath.Base(path), ".") {
			http.ServeFileFS(w, r, frontendFS, "index.html")
			return
		}

		http.NotFound(w, r)
	})

	handler := cors.AllowAll().Handler(mux)

	addr := fmt.Sprintf("%s:%d", config.Host, config.Port)
	fmt.Printf("Server starting at http://%s\n", addr)
	log.Fatal(http.ListenAndServe(addr, handler))
}

func apiListChats(w http.ResponseWriter, r *http.Request) {
	files, err := filepath.Glob(filepath.Join(config.DBDir, "*.db"))
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	type ChatInfo struct {
		Name         string `json:"name"`
		Path         string `json:"path"`
		FirstMessage string `json:"first_message"`
		ModTime      int64  `json:"mod_time"`
	}

	chats := make([]ChatInfo, 0, len(files))
	for _, f := range files {
		info, err := os.Stat(f)
		if err != nil {
			continue
		}
		path := getWorkspacePath(f)
		firstMsg := getFirstUserMessage(f)
		chats = append(chats, ChatInfo{
			Name:         filepath.Base(f),
			Path:         path,
			FirstMessage: firstMsg,
			ModTime:      info.ModTime().Unix(),
		})
	}

	sort.Slice(chats, func(i, j int) bool {
		return chats[i].ModTime > chats[j].ModTime
	})

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string][]ChatInfo{"chats": chats})
}

func apiChatDetail(w http.ResponseWriter, r *http.Request) {
	dbName := r.PathValue("db_name")
	dbUUID := strings.TrimSuffix(dbName, ".db")
	dbPath := filepath.Join(config.DBDir, dbName)

	if _, err := os.Stat(dbPath); os.IsNotExist(err) {
		http.Error(w, "Database not found", http.StatusNotFound)
		return
	}

	messages, err := getMessagesCached(dbPath)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	query := r.URL.Query()
	search := strings.TrimSpace(query.Get("q"))
	role := strings.ToUpper(strings.TrimSpace(query.Get("role")))
	roleCounts := countRoles(messages)
	filtered := filterMessages(messages, search, role)

	anchorStep := -1
	if rawStep := strings.TrimPrefix(strings.TrimSpace(query.Get("step")), "#"); rawStep != "" {
		if value, err := strconv.Atoi(rawStep); err == nil && value >= 0 {
			anchorStep = value
		}
	}
	anchorFound := false
	anchorPosition := -1
	if anchorStep >= 0 {
		for index, message := range filtered {
			if idx, ok := message["idx"].(int); ok && idx == anchorStep {
				anchorFound = true
				anchorPosition = index
				break
			}
		}
	}

	totalMessages := len(messages)
	totalFiltered := len(filtered)
	visible := filtered
	offset := 0
	limit := 0
	if query.Has("limit") || query.Has("offset") || anchorStep >= 0 {
		if value, err := strconv.Atoi(query.Get("limit")); err == nil && value > 0 {
			limit = value
		}
		if anchorFound && limit > 0 {
			offset = (anchorPosition / limit) * limit
		} else if value, err := strconv.Atoi(query.Get("offset")); err == nil && value > 0 {
			offset = value
		}
		if offset >= len(filtered) {
			visible = []map[string]interface{}{}
		} else {
			end := len(filtered)
			if limit > 0 && offset+limit < end {
				end = offset + limit
			}
			visible = filtered[offset:end]
		}
	}

	artifacts := getArtifacts(config.BrainDir, dbUUID)
	path := getWorkspacePath(dbPath)

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"db_name":        dbName,
		"db_uuid":        dbUUID,
		"messages":       visible,
		"artifacts":      artifacts,
		"path":           path,
		"total_messages": totalMessages,
		"total":          totalFiltered,
		"role_counts":    roleCounts,
		"offset":         offset,
		"limit":          limit,
		"anchor_found":   anchorFound,
	})
}

type messageCacheEntry struct {
	path     string
	modTime  time.Time
	size     int64
	messages []map[string]interface{}
}

var (
	messageCacheMu sync.Mutex
	cachedMessages messageCacheEntry
)

func getMessagesCached(dbPath string) ([]map[string]interface{}, error) {
	info, err := os.Stat(dbPath)
	if err != nil {
		return nil, err
	}

	messageCacheMu.Lock()
	defer messageCacheMu.Unlock()

	if cachedMessages.path == dbPath &&
		cachedMessages.modTime.Equal(info.ModTime()) &&
		cachedMessages.size == info.Size() {
		return cachedMessages.messages, nil
	}

	messages, err := getMessages(dbPath)
	if err != nil {
		return nil, err
	}
	cachedMessages = messageCacheEntry{
		path:     dbPath,
		modTime:  info.ModTime(),
		size:     info.Size(),
		messages: messages,
	}
	return messages, nil
}

func countRoles(messages []map[string]interface{}) map[string]int {
	counts := map[string]int{
		"ALL":         len(messages),
		"USER":        0,
		"ASSISTANT":   0,
		"OBSERVATION": 0,
		"SYSTEM":      0,
		"ERROR":       0,
	}
	for _, message := range messages {
		if role, ok := message["role"].(string); ok {
			if _, exists := counts[role]; exists {
				counts[role]++
			}
		}
	}
	return counts
}

func filterMessages(messages []map[string]interface{}, search, role string) []map[string]interface{} {
	query := strings.ToLower(search)
	filtered := make([]map[string]interface{}, 0, len(messages))
	for _, message := range messages {
		if role != "" && role != "ALL" {
			messageRole, _ := message["role"].(string)
			if messageRole != role {
				continue
			}
		}
		if query != "" && !messageMatches(message, query) {
			continue
		}
		filtered = append(filtered, message)
	}
	return filtered
}

func messageMatches(message map[string]interface{}, query string) bool {
	idx := fmt.Sprintf("%d", message["idx"])
	if idx == query || "#"+idx == query || "step "+idx == query {
		return true
	}
	if value, ok := message["content"].(string); ok && strings.Contains(strings.ToLower(value), query) {
		return true
	}
	if value, ok := message["thought"].(string); ok && strings.Contains(strings.ToLower(value), query) {
		return true
	}
	if value, ok := message["key"].(string); ok && strings.Contains(strings.ToLower(value), query) {
		return true
	}
	if value, ok := message["notification_type"].(string); ok && strings.Contains(strings.ToLower(value), query) {
		return true
	}
	if toolCall, ok := message["tool_call"].(map[string]interface{}); ok {
		if value, ok := toolCall["tool_name"].(string); ok && strings.Contains(strings.ToLower(value), query) {
			return true
		}
		if args := toolCall["args"]; args != nil {
			if encoded, err := json.Marshal(args); err == nil && strings.Contains(strings.ToLower(string(encoded)), query) {
				return true
			}
		}
		if value, ok := toolCall["args_raw"].(string); ok && strings.Contains(strings.ToLower(value), query) {
			return true
		}
	}
	return false
}

func getMessages(dbPath string) ([]map[string]interface{}, error) {
	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return nil, err
	}
	defer db.Close()

	rows, err := db.Query("SELECT idx, step_type, step_payload FROM steps ORDER BY idx")
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var messages []map[string]interface{}
	for rows.Next() {
		var idx int
		var stepType int
		var payload []byte
		if err := rows.Scan(&idx, &stepType, &payload); err != nil {
			continue
		}

		step := &pb.Step{}
		if err := proto.Unmarshal(payload, step); err != nil {
			continue
		}
		wireFields, _ := decodeWireFields(payload)

		msg := map[string]interface{}{
			"idx":  idx,
			"type": stepType,
		}

		if step.UserMessage != nil {
			content := step.UserMessage.TextContent_2
			if content == "" && step.UserMessage.NestedContent_3 != nil {
				content = step.UserMessage.NestedContent_3.RawText
			}
			if content == "" {
				content = extractUserCommand(wireFields)
			}
			msg["role"] = "USER"
			msg["content"] = content
			messages = append(messages, msg)
		} else if step.AssistantMessage != nil {
			msg["role"] = "ASSISTANT"
			content := step.AssistantMessage.TextContent
			if content == "" {
				content = step.AssistantMessage.TextContentAlt
			}
			if step.AssistantMessage.Thought != "" {
				msg["thought"] = step.AssistantMessage.Thought
			}
			if content == "" && step.AssistantMessage.ToolDirective == nil && step.AssistantMessage.Thought == "" {
				continue
			}
			if step.AssistantMessage.ToolDirective != nil {
				td := step.AssistantMessage.ToolDirective
				toolCall := map[string]interface{}{
					"tool_name": td.ToolName,
				}
				var args interface{}
				if err := json.Unmarshal([]byte(td.ArgsJson), &args); err != nil {
					toolCall["args_raw"] = td.ArgsJson
				} else {
					toolCall["args"] = args
				}
				msg["tool_call"] = toolCall
			}
			msg["content"] = content
			messages = append(messages, msg)
		} else if step.ToolExecution != nil {
			msg["role"] = "OBSERVATION"
			content, key := extractToolOutputV2(wireBytes(wireFields, 140), step.Metadata)
			if content == "" && step.ToolExecution.Result != nil {
				content = step.ToolExecution.Result.Content
				if content == "" && step.ToolExecution.Result.Info != nil {
					content = step.ToolExecution.Result.Info.StatusDesc
				}
				if content == "" && step.ToolExecution.Result.FilePath != "" {
					content = fmt.Sprintf("(Saved to %s)", step.ToolExecution.Result.FilePath)
				}
			}
			if content == "" {
				continue
			}
			msg["content"] = content
			if key != "" {
				msg["key"] = key
			}
			messages = append(messages, msg)
		} else if step.ToolOutput != nil {
			msg["role"] = "OBSERVATION"
			msg["content"] = step.ToolOutput.Content
			msg["key"] = step.ToolOutput.Key
			messages = append(messages, msg)
		} else if step.SystemNotification != nil {
			msg["role"] = "SYSTEM"
			content, kind := extractTaskEvent(wireBytes(wireFields, 114))
			if content == "" {
				content = step.SystemNotification.Message
			}
			if kind == "" {
				kind = step.SystemNotification.NotificationType
			}
			if content == "" {
				continue
			}
			msg["content"] = content
			if kind != "" {
				msg["notification_type"] = kind
			}
			messages = append(messages, msg)
		} else if apiError := wireBytes(wireFields, 24); len(apiError) > 0 {
			content := extractAPIError(apiError)
			if content == "" {
				continue
			}
			msg["role"] = "ERROR"
			msg["content"] = content
			messages = append(messages, msg)
		} else if summary := wireBytes(wireFields, 30); len(summary) > 0 {
			content, title := extractStepSummary(summary)
			if content == "" {
				continue
			}
			msg["role"] = "SYSTEM"
			msg["content"] = content
			if title != "" {
				msg["key"] = title
			}
			messages = append(messages, msg)
		}
	}

	return messages, nil
}

type ArtifactItem struct {
	Path     string `json:"path"`
	Name     string `json:"name"`
	Size     int64  `json:"size"`
	ModTime  int64  `json:"mod_time"`
	Category string `json:"category"`
}

func getArtifacts(brainDir, dbUUID string) []ArtifactItem {
	brainPath := filepath.Join(brainDir, dbUUID)
	var items []ArtifactItem
	if _, err := os.Stat(brainPath); os.IsNotExist(err) {
		return items
	}

	filepath.Walk(brainPath, func(path string, info os.FileInfo, err error) error {
		if err != nil || info.IsDir() {
			return nil
		}
		rel, err := filepath.Rel(brainPath, path)
		if err != nil {
			return nil
		}

		// Filter out internal noisy step outputs, messages, and chunk files
		if strings.Contains(rel, ".system_generated/steps") ||
			strings.Contains(rel, ".system_generated/messages") ||
			strings.Contains(rel, "chunks/") {
			return nil
		}

		category := "artifact"
		if strings.HasPrefix(rel, "scratch/") || strings.HasPrefix(rel, "scratch\\") {
			category = "scratch"
		} else if strings.HasPrefix(rel, ".system_generated/") {
			category = "log"
		}

		items = append(items, ArtifactItem{
			Path:     rel,
			Name:     filepath.Base(rel),
			Size:     info.Size(),
			ModTime:  info.ModTime().Unix(),
			Category: category,
		})
		return nil
	})

	catOrder := map[string]int{"artifact": 0, "scratch": 1, "log": 2}
	sort.Slice(items, func(i, j int) bool {
		if catOrder[items[i].Category] != catOrder[items[j].Category] {
			return catOrder[items[i].Category] < catOrder[items[j].Category]
		}
		return items[i].ModTime > items[j].ModTime
	})

	return items
}

func apiViewArtifact(w http.ResponseWriter, r *http.Request) {
	dbUUID := r.PathValue("db_uuid")
	path := r.PathValue("path")
	fullPath := filepath.Join(config.BrainDir, dbUUID, path)

	if info, err := os.Stat(fullPath); os.IsNotExist(err) || info.IsDir() {
		http.Error(w, "Artifact not found", http.StatusNotFound)
		return
	}

	f, err := os.Open(fullPath)
	if err != nil {
		http.Error(w, fmt.Sprintf("Error reading artifact: %v", err), http.StatusInternalServerError)
		return
	}
	defer f.Close()

	w.Header().Set("Content-Type", contentTypeForPath(fullPath))
	io.Copy(w, f)
}

func contentTypeForPath(path string) string {
	ext := strings.ToLower(filepath.Ext(path))
	contentType := mime.TypeByExtension(ext)
	if contentType != "" {
		return contentType
	}
	switch ext {
	case ".md":
		return "text/markdown; charset=utf-8"
	case ".json", ".jsonl":
		return "application/json; charset=utf-8"
	case ".log", ".txt", ".py", ".sh", ".bash", ".go", ".rs", ".ts", ".js":
		return "text/plain; charset=utf-8"
	default:
		return "text/plain; charset=utf-8"
	}
}

func fileURIToPath(raw string) (string, error) {
	parsed, err := url.Parse(raw)
	if err != nil {
		return "", err
	}
	if parsed.Scheme != "file" {
		return "", fmt.Errorf("unsupported file URL")
	}
	path := parsed.Path
	if parsed.Host != "" && parsed.Host != "localhost" {
		path = "//" + parsed.Host + path
	}
	if runtime.GOOS == "windows" && len(path) >= 3 && path[0] == '/' && path[2] == ':' {
		path = path[1:]
	}
	return filepath.Clean(filepath.FromSlash(path)), nil
}

func apiViewWorkspaceFile(w http.ResponseWriter, r *http.Request) {
	dbUUID := r.PathValue("db_uuid")
	if dbUUID == "" || dbUUID == "." || dbUUID == ".." || strings.ContainsAny(dbUUID, `/\`) {
		http.Error(w, "Invalid conversation ID", http.StatusBadRequest)
		return
	}

	workspaceURI := getWorkspacePath(filepath.Join(config.DBDir, dbUUID+".db"))
	if workspaceURI == "" {
		http.Error(w, "Workspace not found", http.StatusNotFound)
		return
	}
	root, err := fileURIToPath(workspaceURI)
	if err != nil {
		http.Error(w, "Invalid workspace path", http.StatusInternalServerError)
		return
	}

	query := r.URL.Query()
	fileURI := query.Get("file")
	relativePath := query.Get("path")
	if fileURI == "" && relativePath == "" {
		http.Error(w, "Missing file or path", http.StatusBadRequest)
		return
	}

	var target string
	if fileURI != "" {
		target, err = fileURIToPath(fileURI)
		if err != nil {
			http.Error(w, "Invalid file URL", http.StatusBadRequest)
			return
		}
	} else {
		if decoded, err := url.PathUnescape(relativePath); err == nil {
			relativePath = decoded
		}
		relativePath = strings.TrimLeft(strings.ReplaceAll(relativePath, `\`, "/"), "/")
		target = filepath.Join(root, filepath.FromSlash(relativePath))
	}

	root = filepath.Clean(root)
	target = filepath.Clean(target)
	relativeToRoot, err := filepath.Rel(root, target)
	if err != nil || relativeToRoot == ".." ||
		strings.HasPrefix(relativeToRoot, ".."+string(os.PathSeparator)) ||
		filepath.IsAbs(relativeToRoot) {
		http.Error(w, "File is outside the conversation workspace", http.StatusForbidden)
		return
	}

	info, err := os.Stat(target)
	if err != nil {
		http.Error(w, "File not found", http.StatusNotFound)
		return
	}
	if info.IsDir() {
		entries, err := os.ReadDir(target)
		if err != nil {
			http.Error(w, "Failed to read directory", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		fmt.Fprintf(w, "%s/\n\n", relativeToRoot)
		for _, entry := range entries {
			name := entry.Name()
			if entry.IsDir() {
				name += "/"
			}
			fmt.Fprintln(w, name)
		}
		return
	}

	f, err := os.Open(target)
	if err != nil {
		http.Error(w, fmt.Sprintf("Error reading file: %v", err), http.StatusInternalServerError)
		return
	}
	defer f.Close()

	w.Header().Set("Content-Type", contentTypeForPath(target))
	http.ServeContent(w, r, info.Name(), info.ModTime(), f)
}

func getWorkspacePath(dbPath string) string {
	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return ""
	}
	defer db.Close()

	// Try trajectory_metadata_blob first
	var data []byte
	err = db.QueryRow("SELECT data FROM trajectory_metadata_blob WHERE id='main'").Scan(&data)
	if err == nil {
		path := extractPathFromBlob(data)
		if path != "" {
			return path
		}
	}

	// Try executor_metadata
	err = db.QueryRow("SELECT data FROM executor_metadata ORDER BY idx DESC LIMIT 1").Scan(&data)
	if err == nil {
		path := extractPathFromBlob(data)
		if path != "" {
			return path
		}
	}

	// Try steps table metadata
	rows, err := db.Query("SELECT metadata FROM steps ORDER BY idx DESC")
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var metadata []byte
			if err := rows.Scan(&metadata); err == nil {
				path := extractPathFromBlob(metadata)
				if path != "" {
					return path
				}
			}
		}
	}

	return ""
}

func extractPathFromBlob(data []byte) string {
	pos := bytes.Index(data, []byte("file:///"))
	if pos == -1 {
		return ""
	}

	// Decode varint backward
	length := decodeVarintBackward(data, pos)
	if length <= 0 || pos+length > len(data) {
		return ""
	}

	return string(data[pos : pos+length])
}

func decodeVarintBackward(data []byte, pos int) int {
	if pos <= 0 {
		return 0
	}
	end := pos - 1
	start := end
	for start > 0 && (data[start-1]&0x80) != 0 {
		start--
	}
	var val int
	var shift uint
	for idx := start; idx <= end; idx++ {
		b := data[idx]
		val |= int(b&0x7f) << shift
		shift += 7
	}
	return val
}

type wireField struct {
	number   int
	wireType int
	varint   uint64
	data     []byte
}

func decodeVarint(data []byte, offset int) (uint64, int, bool) {
	var value uint64
	for shift := uint(0); shift < 64 && offset < len(data); shift += 7 {
		current := data[offset]
		offset++
		value |= uint64(current&0x7f) << shift
		if current&0x80 == 0 {
			return value, offset, true
		}
	}
	return 0, offset, false
}

func decodeWireFields(data []byte) ([]wireField, error) {
	fields := make([]wireField, 0, 8)
	for offset := 0; offset < len(data); {
		tag, next, ok := decodeVarint(data, offset)
		if !ok || tag == 0 {
			return nil, fmt.Errorf("invalid protobuf tag")
		}
		offset = next

		field := wireField{
			number:   int(tag >> 3),
			wireType: int(tag & 0x7),
		}
		switch field.wireType {
		case 0:
			value, next, ok := decodeVarint(data, offset)
			if !ok {
				return nil, fmt.Errorf("invalid protobuf varint")
			}
			field.varint = value
			offset = next
		case 1:
			if offset+8 > len(data) {
				return nil, fmt.Errorf("truncated fixed64 field")
			}
			field.data = data[offset : offset+8]
			offset += 8
		case 2:
			length, next, ok := decodeVarint(data, offset)
			if !ok || length > uint64(len(data)-next) {
				return nil, fmt.Errorf("invalid protobuf length-delimited field")
			}
			offset = next
			field.data = data[offset : offset+int(length)]
			offset += int(length)
		case 5:
			if offset+4 > len(data) {
				return nil, fmt.Errorf("truncated fixed32 field")
			}
			field.data = data[offset : offset+4]
			offset += 4
		default:
			return nil, fmt.Errorf("unsupported protobuf wire type %d", field.wireType)
		}
		fields = append(fields, field)
	}
	return fields, nil
}

func wireBytes(fields []wireField, number int) []byte {
	for _, field := range fields {
		if field.number == number && field.wireType == 2 {
			return field.data
		}
	}
	return nil
}

func wireBytesAll(fields []wireField, number int) [][]byte {
	var values [][]byte
	for _, field := range fields {
		if field.number == number && field.wireType == 2 {
			values = append(values, field.data)
		}
	}
	return values
}

func wireVarint(fields []wireField, number int) (uint64, bool) {
	for _, field := range fields {
		if field.number == number && field.wireType == 0 {
			return field.varint, true
		}
	}
	return 0, false
}

func wireText(data []byte) string {
	if len(data) == 0 {
		return ""
	}
	return strings.TrimSpace(strings.ToValidUTF8(string(data), "\uFFFD"))
}

func likelyText(data []byte) string {
	if len(data) == 0 || !utf8.Valid(data) {
		return ""
	}
	text := strings.TrimSpace(string(data))
	for _, char := range text {
		if char == 0 || (unicode.IsControl(char) && char != '\n' && char != '\r' && char != '\t') {
			return ""
		}
	}
	return text
}

func markdownCodeBlock(language, content string) string {
	content = strings.TrimRight(content, "\r\n")
	fence := "```"
	for strings.Contains(content, fence) {
		fence += "`"
	}
	return fence + language + "\n" + content + "\n" + fence
}

func propertyValue(properties map[string]string, key string) string {
	for currentKey, value := range properties {
		if strings.EqualFold(currentKey, key) {
			return value
		}
	}
	return ""
}

func parseToolProperties(data []byte) map[string]string {
	fields, err := decodeWireFields(data)
	if err != nil {
		return nil
	}
	properties := make(map[string]string)
	for _, rawProperty := range wireBytesAll(fields, 1) {
		propertyFields, err := decodeWireFields(rawProperty)
		if err != nil {
			continue
		}
		key := wireText(wireBytes(propertyFields, 1))
		value := wireText(wireBytes(propertyFields, 2))
		if key != "" && value != "" {
			properties[key] = value
		}
	}
	return properties
}

type toolDisplayBody struct {
	text        string
	command     string
	workingDir  string
	output      string
	exitCode    uint64
	hasExitCode bool
	isExecution bool
}

type toolDisplay struct {
	status   string
	tool     string
	category string
	items    []string
	body     toolDisplayBody
}

func fileReferenceFromField(data []byte) string {
	if text := likelyText(data); text != "" {
		return text
	}
	fields, err := decodeWireFields(data)
	if err != nil {
		return ""
	}
	return likelyText(wireBytes(fields, 1))
}

func displayItems(data []byte) []string {
	if text := likelyText(data); text != "" {
		return []string{text}
	}
	fields, err := decodeWireFields(data)
	if err != nil {
		return nil
	}
	var items []string
	for _, field := range fields {
		if field.wireType != 2 {
			continue
		}
		switch field.number {
		case 1:
			if text := likelyText(field.data); text != "" {
				items = append(items, text)
			}
		case 2, 4:
			if text := fileReferenceFromField(field.data); text != "" {
				items = append(items, text)
			}
		}
	}
	return items
}

func parseToolDisplayBody(data []byte) toolDisplayBody {
	if text := likelyText(data); text != "" {
		return toolDisplayBody{text: text}
	}
	fields, err := decodeWireFields(data)
	if err != nil {
		return toolDisplayBody{}
	}

	var body toolDisplayBody
	for _, field := range fields {
		if field.wireType != 2 {
			continue
		}
		switch field.number {
		case 1:
			if text := likelyText(field.data); text != "" {
				if body.text == "" {
					body.text = text
				} else {
					body.text += "\n\n" + text
				}
			}
		case 3:
			executionFields, err := decodeWireFields(field.data)
			if err != nil {
				continue
			}
			body.command = wireText(wireBytes(executionFields, 1))
			body.workingDir = wireText(wireBytes(executionFields, 2))
			if exitCode, ok := wireVarint(executionFields, 3); ok {
				body.exitCode = exitCode
				body.hasExitCode = true
			}
			body.output = wireText(wireBytes(executionFields, 4))
			body.isExecution = body.command != "" || body.workingDir != "" ||
				body.output != "" || body.hasExitCode
		}
	}
	return body
}

func parseToolDisplay(data []byte) toolDisplay {
	fields, err := decodeWireFields(data)
	if err != nil {
		return toolDisplay{body: toolDisplayBody{text: likelyText(data)}}
	}

	var display toolDisplay
	for _, field := range fields {
		if field.wireType != 2 {
			continue
		}
		switch field.number {
		case 1, 2:
			if text := likelyText(field.data); text != "" {
				display.items = append(display.items, text)
			}
		case 5:
			display.status = likelyText(field.data)
		case 6:
			display.tool = likelyText(field.data)
		case 7:
			display.category = likelyText(field.data)
		case 9:
			display.items = append(display.items, displayItems(field.data)...)
		case 10:
			display.body = parseToolDisplayBody(field.data)
		}
	}
	return display
}

func toolDisplayHeader(display toolDisplay) string {
	parts := make([]string, 0, 2)
	if display.status != "" {
		parts = append(parts, display.status)
	}
	if display.tool != "" {
		parts = append(parts, display.tool)
	}
	return strings.Join(parts, " - ")
}

func formatToolDisplay(display toolDisplay) string {
	var sections []string
	if header := toolDisplayHeader(display); header != "" {
		sections = append(sections, "**"+header+"**")
	}
	if len(display.items) > 0 {
		items := make([]string, 0, len(display.items))
		for _, item := range display.items {
			items = append(items, "- "+item)
		}
		sections = append(sections, strings.Join(items, "\n"))
	}
	if display.body.text != "" {
		sections = append(sections, display.body.text)
	}
	if display.body.isExecution {
		var execution []string
		if display.body.command != "" {
			execution = append(execution, "**Command**\n\n"+markdownCodeBlock("sh", display.body.command))
		}
		var metadata []string
		if display.body.workingDir != "" {
			metadata = append(metadata, "- **Directory:** `"+display.body.workingDir+"`")
		}
		if display.body.hasExitCode {
			metadata = append(metadata, fmt.Sprintf("- **Exit code:** %d", display.body.exitCode))
		}
		if len(metadata) > 0 {
			execution = append(execution, strings.Join(metadata, "\n"))
		}
		if display.body.output != "" {
			execution = append(execution, "**Output**\n\n"+markdownCodeBlock("text", display.body.output))
		}
		sections = append(sections, strings.Join(execution, "\n\n"))
	}
	return strings.Join(sections, "\n\n")
}

func formatDirectToolOutput(display toolDisplay, direct string) string {
	if display.body.isExecution && display.body.output != "" {
		return formatToolDisplay(display)
	}
	var sections []string
	if header := toolDisplayHeader(display); header != "" {
		sections = append(sections, "**"+header+"**")
	}
	if len(display.items) > 0 {
		items := make([]string, 0, len(display.items))
		for _, item := range display.items {
			items = append(items, "- "+item)
		}
		sections = append(sections, strings.Join(items, "\n"))
	}
	if display.tool == "terminal" || display.category == "terminal" {
		sections = append(sections, markdownCodeBlock("text", direct))
	} else {
		sections = append(sections, direct)
	}
	return strings.Join(sections, "\n\n")
}

func extractToolOutputV2(data []byte, metadata *pb.StepMetadata) (string, string) {
	fields, err := decodeWireFields(data)
	if err != nil {
		return wireText(data), ""
	}
	properties := parseToolProperties(data)
	key := propertyValue(properties, "toolSummary")
	if key == "" && metadata != nil {
		key = metadata.ToolSummary
		if key == "" && metadata.ToolCall != nil {
			key = metadata.ToolCall.ToolName
		}
	}

	var content []string
	for _, rawResult := range wireBytesAll(fields, 2) {
		resultFields, err := decodeWireFields(rawResult)
		if err != nil {
			continue
		}
		var display toolDisplay
		if displayData := wireBytes(resultFields, 3); len(displayData) > 0 {
			display = parseToolDisplay(displayData)
		}
		if direct := wireText(wireBytes(resultFields, 1)); direct != "" {
			content = append(content, formatDirectToolOutput(display, direct))
		} else if formatted := formatToolDisplay(display); formatted != "" {
			content = append(content, formatted)
		}
	}
	if len(content) == 0 {
		if commandLine := propertyValue(properties, "CommandLine"); commandLine != "" {
			content = append(content, markdownCodeBlock("sh", commandLine))
		}
	}
	return strings.Join(content, "\n\n"), key
}

func extractAPIError(data []byte) string {
	fields, err := decodeWireFields(data)
	if err != nil {
		return wireText(data)
	}
	if detail := wireBytes(fields, 3); len(detail) > 0 {
		if detailFields, err := decodeWireFields(detail); err == nil {
			if message := wireText(wireBytes(detailFields, 2)); message != "" {
				return message
			}
		}
	}
	return ""
}

func extractStepSummary(data []byte) (string, string) {
	fields, err := decodeWireFields(data)
	if err != nil {
		return "", ""
	}
	title := wireText(wireBytes(fields, 4))
	if summary := wireText(wireBytes(fields, 5)); summary != "" {
		return summary, title
	}
	content := wireText(wireBytes(fields, 19))
	if title == "" {
		return content, ""
	}
	if content == "" {
		return title, ""
	}
	return title + "\n\n" + content, title
}

func extractTaskEvent(data []byte) (string, string) {
	fields, err := decodeWireFields(data)
	if err != nil {
		return "", ""
	}
	kind := wireText(wireBytes(fields, 3))
	if notification := wireBytes(fields, 2); len(notification) > 0 {
		if notificationFields, err := decodeWireFields(notification); err == nil {
			title := wireText(wireBytes(notificationFields, 1))
			body := wireText(wireBytes(notificationFields, 2))
			switch {
			case title != "" && body != "":
				return title + "\n\n" + body, kind
			case body != "":
				return body, kind
			case title != "":
				return title, kind
			}
		}
	}
	if raw := wireText(wireBytes(fields, 1)); raw != "" {
		return raw, kind
	}
	return "", kind
}

func extractUserCommand(fields []wireField) string {
	userData := wireBytes(fields, 19)
	if len(userData) == 0 {
		return ""
	}
	userFields, err := decodeWireFields(userData)
	if err != nil {
		return ""
	}
	for _, rawNested := range wireBytesAll(userFields, 3) {
		nestedFields, err := decodeWireFields(rawNested)
		if err != nil {
			continue
		}
		for _, rawCommand := range wireBytesAll(nestedFields, 2) {
			commandFields, err := decodeWireFields(rawCommand)
			if err != nil {
				continue
			}
			for _, rawCommandEntry := range wireBytesAll(commandFields, 27) {
				entryFields, err := decodeWireFields(rawCommandEntry)
				if err != nil {
					continue
				}
				for _, rawCommandValue := range wireBytesAll(entryFields, 1) {
					valueFields, err := decodeWireFields(rawCommandValue)
					if err != nil {
						continue
					}
					command := wireText(wireBytes(valueFields, 1))
					if command != "" {
						return "/" + strings.TrimPrefix(command, "/")
					}
				}
			}
		}
	}
	return ""
}

func getFirstUserMessage(dbPath string) string {
	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return ""
	}
	defer db.Close()

	rows, err := db.Query("SELECT step_payload FROM steps ORDER BY idx")
	if err != nil {
		return ""
	}
	defer rows.Close()

	for rows.Next() {
		var payload []byte
		if err := rows.Scan(&payload); err != nil {
			continue
		}

		step := &pb.Step{}
		if err := proto.Unmarshal(payload, step); err != nil {
			continue
		}

		if step.UserMessage != nil {
			content := step.UserMessage.TextContent_2
			if content == "" && step.UserMessage.NestedContent_3 != nil {
				content = step.UserMessage.NestedContent_3.RawText
			}
			if content == "" {
				wireFields, _ := decodeWireFields(payload)
				content = extractUserCommand(wireFields)
			}
			if content != "" {
				return content
			}
		}
	}
	return ""
}
