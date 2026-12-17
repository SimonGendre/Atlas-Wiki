package logger

import (
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const maxLogFileBytes = 10 << 20 // 10 MiB

// Logger writes structured audit and lifecycle logs to both stdout (Docker console)
// and a persistent log file under <DATA_DIR>/logs/atlas-wiki.log.
type Logger struct {
	mu       sync.Mutex
	filePath string
	file     *os.File
	std      *log.Logger
}

func New(dataDir string) (*Logger, error) {
	logDir := filepath.Join(dataDir, "logs")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		return nil, fmt.Errorf("create logs dir: %w", err)
	}
	logPath := filepath.Join(logDir, "atlas-wiki.log")
	f, err := os.OpenFile(logPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err != nil {
		return nil, fmt.Errorf("open log file: %w", err)
	}

	l := &Logger{
		filePath: logPath,
		file:     f,
		std:      log.New(io.MultiWriter(os.Stdout, f), "", 0),
	}
	return l, nil
}

func (l *Logger) Close() {
	if l == nil {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.file != nil {
		_ = l.file.Close()
		l.file = nil
	}
}

func (l *Logger) rotateIfNeededLocked() {
	if l.file == nil {
		return
	}
	info, err := l.file.Stat()
	if err != nil || info.Size() < maxLogFileBytes {
		return
	}
	_ = l.file.Close()
	backup := l.filePath + "." + time.Now().UTC().Format("20060102-150405")
	_ = os.Rename(l.filePath, backup)
	f, err := os.OpenFile(l.filePath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err == nil {
		l.file = f
		l.std.SetOutput(io.MultiWriter(os.Stdout, f))
	} else {
		l.file = nil
		l.std.SetOutput(os.Stdout)
	}
}

func (l *Logger) Event(action, message string, kv ...any) {
	ts := time.Now().UTC().Format(time.RFC3339)
	line := fmt.Sprintf("%s [%s] %s", ts, action, message)
	for i := 0; i+1 < len(kv); i += 2 {
		line += fmt.Sprintf(" %v=%q", kv[i], fmt.Sprint(kv[i+1]))
	}

	if l == nil {
		fmt.Fprintln(os.Stdout, line)
		return
	}

	l.mu.Lock()
	defer l.mu.Unlock()
	l.rotateIfNeededLocked()
	l.std.Println(line)
}

func (l *Logger) Info(action, message string, kv ...any) {
	l.Event("INFO/"+action, message, kv...)
}

func (l *Logger) Warn(action, message string, kv ...any) {
	l.Event("WARN/"+action, message, kv...)
}

func (l *Logger) Error(action, message string, kv ...any) {
	l.Event("ERROR/"+action, message, kv...)
}
