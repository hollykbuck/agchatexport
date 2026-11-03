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
	"os"
	"path/filepath"
	"runtime/debug"
	"sort"
	"strings"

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

	// Serve static files
	frontendFS, err := fs.Sub(embeddedFrontend, "frontend/out")
	if err != nil {
		log.Fatal(err)
	}
	fileServer := http.FileServer(http.FS(frontendFS))

	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		// Only handle GET for static files
		if r.Method != http.MethodGet {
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
			r.URL.Path = "/" + path
			fileServer.ServeHTTP(w, r)
			return
		}

		if fi, err := fs.Stat(frontendFS, path+".html"); err == nil && !fi.IsDir() {
			r.URL.Path = "/" + path + ".html"
			fileServer.ServeHTTP(w, r)
			return
		}

		// If not found and it's not a file-like path (no extension), serve index.html
		if !strings.Contains(filepath.Base(path), ".") {
			r.URL.Path = "/index.html"
			fileServer.ServeHTTP(w, r)
			return
		}

		// Otherwise, let FileServer return 404
		fileServer.ServeHTTP(w, r)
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

	messages, err := getMessages(dbPath)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	artifacts := getArtifacts(config.BrainDir, dbUUID)
	path := getWorkspacePath(dbPath)

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"db_name":   dbName,
		"db_uuid":   dbUUID,
		"messages":  messages,
		"artifacts": artifacts,
		"path":      path,
	})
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

		msg := map[string]interface{}{
			"idx":  idx,
			"type": stepType,
		}

		if step.UserMessage != nil {
			content := step.UserMessage.TextContent_2
			if content == "" && step.UserMessage.NestedContent_3 != nil {
				content = step.UserMessage.NestedContent_3.RawText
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
			content := ""
			if step.ToolExecution.Result != nil {
				content = step.ToolExecution.Result.Content
				if content == "" && step.ToolExecution.Result.Info != nil {
					content = step.ToolExecution.Result.Info.StatusDesc
				}
				if content == "" && step.ToolExecution.Result.FilePath != "" {
					content = fmt.Sprintf("(Saved to %s)", step.ToolExecution.Result.FilePath)
				}
			}
			msg["content"] = content
			messages = append(messages, msg)
		} else if step.ToolOutput != nil {
			msg["role"] = "OBSERVATION"
			msg["content"] = step.ToolOutput.Content
			msg["key"] = step.ToolOutput.Key
			messages = append(messages, msg)
		} else if step.SystemNotification != nil {
			msg["role"] = "SYSTEM"
			msg["content"] = step.SystemNotification.Message
			msg["notification_type"] = step.SystemNotification.NotificationType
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

	ext := strings.ToLower(filepath.Ext(fullPath))
	contentType := mime.TypeByExtension(ext)
	if contentType == "" {
		switch ext {
		case ".md":
			contentType = "text/markdown; charset=utf-8"
		case ".json", ".jsonl":
			contentType = "application/json; charset=utf-8"
		case ".log", ".txt":
			contentType = "text/plain; charset=utf-8"
		case ".py", ".sh", ".bash", ".go", ".rs", ".ts", ".js":
			contentType = "text/plain; charset=utf-8"
		default:
			contentType = "text/plain; charset=utf-8"
		}
	}
	w.Header().Set("Content-Type", contentType)
	io.Copy(w, f)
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
			if content != "" {
				return content
			}
		}
	}
	return ""
}
