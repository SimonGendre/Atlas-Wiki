package models

import (
	"crypto/rand"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"time"
)

func NewID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func NowISO() string {
	return time.Now().UTC().Format(time.RFC3339)
}

var nonSlugRe = regexp.MustCompile(`[^a-z0-9]+`)

func Slugify(input string) string {
	s := strings.ToLower(strings.TrimSpace(input))
	s = nonSlugRe.ReplaceAllString(s, "-")
	s = strings.Trim(s, "-")
	if s == "" {
		return "world"
	}
	return s
}

type World struct {
	ID          string `json:"id"`
	Slug        string `json:"slug"`
	Name        string `json:"name"`
	Description string `json:"description"`
	CreatedAt   string `json:"created_at"`
	UpdatedAt   string `json:"updated_at"`
}

type Asset struct {
	ID        string `json:"id"`
	WorldID   string `json:"world_id"`
	Filename  string `json:"filename"`
	MimeType  string `json:"mime_type"`
	Width     int    `json:"width"`
	Height    int    `json:"height"`
	SizeBytes int64  `json:"size_bytes"`
	CreatedAt string `json:"created_at"`
	URL       string `json:"url"`
}

type Entry struct {
	ID         string            `json:"id"`
	WorldID    string            `json:"world_id"`
	ParentID   *string           `json:"parent_id"`
	SortOrder  int               `json:"sort_order"`
	Title      string            `json:"title"`
	Kind       string            `json:"kind"`
	ContentMD  string            `json:"content_md"`
	Properties map[string]string `json:"properties"`
	MapAssetID *string           `json:"map_asset_id"`
	MapAsset   *Asset            `json:"map_asset,omitempty"`
	Visibility string            `json:"visibility"`
	CreatedAt  string            `json:"created_at"`
	UpdatedAt  string            `json:"updated_at"`
}

type EntrySummary struct {
	ID         string  `json:"id"`
	WorldID    string  `json:"world_id"`
	ParentID   *string `json:"parent_id"`
	SortOrder  int     `json:"sort_order"`
	Title      string  `json:"title"`
	Kind       string  `json:"kind"`
	HasMap     bool    `json:"has_map"`
	MapAssetID *string `json:"map_asset_id,omitempty"`
	Visibility string  `json:"visibility"`
	Excerpt    string  `json:"excerpt,omitempty"`
	UpdatedAt  string  `json:"updated_at"`
}

type Journal struct {
	ID          string         `json:"id"`
	WorldID     string         `json:"world_id"`
	SessionNum  int            `json:"session_num"`
	Title       string         `json:"title"`
	RealDate    string         `json:"real_date"`
	InWorldDate string         `json:"in_world_date"`
	ContentMD   string         `json:"content_md"`
	Visibility  string         `json:"visibility"`
	Mentions    []EntrySummary `json:"mentions,omitempty"`
	CreatedAt   string         `json:"created_at"`
	UpdatedAt   string         `json:"updated_at"`
}

type JournalSummary struct {
	ID          string `json:"id"`
	SessionNum  int    `json:"session_num"`
	Title       string `json:"title"`
	RealDate    string `json:"real_date"`
	InWorldDate string `json:"in_world_date"`
}

type MapPin struct {
	ID            string        `json:"id"`
	WorldID       string        `json:"world_id"`
	MapEntryID    string        `json:"map_entry_id"`
	TargetEntryID *string       `json:"target_entry_id"`
	TargetEntry   *EntrySummary `json:"target_entry,omitempty"`
	Label         string        `json:"label"`
	X             float64       `json:"x"`
	Y             float64       `json:"y"`
	Category      string        `json:"category"`
	Color         string        `json:"color"`
	Icon          string        `json:"icon"`
	Visibility    string        `json:"visibility"`
	CreatedAt     string        `json:"created_at"`
}

type ApplicableMap struct {
	MapEntryID   string   `json:"map_entry_id"`
	MapEntryName string   `json:"map_entry_name"`
	Asset        Asset    `json:"asset"`
	Pins         []MapPin `json:"pins"`
	FocusedPinID *string  `json:"focused_pin_id,omitempty"`
	IsOwnMap     bool     `json:"is_own_map"`
}

type EntryContext struct {
	Ancestors       []EntrySummary   `json:"ancestors"`
	Children        []EntrySummary   `json:"children"`
	OutgoingLinks   []EntrySummary   `json:"outgoing_links"`
	Backlinks       []EntrySummary   `json:"backlinks"`
	JournalMentions []JournalSummary `json:"journal_mentions"`
	ApplicableMap   *ApplicableMap   `json:"applicable_map"`
}

type SearchResult struct {
	DocType string `json:"doc_type"` // "entry" | "journal"
	DocID   string `json:"doc_id"`
	Title   string `json:"title"`
	Kind    string `json:"kind,omitempty"`
	Snippet string `json:"snippet"`
}

func NormalizePropertyKey(key string) string {
	return strings.ToLower(strings.TrimSpace(key))
}

func NormalizeProperties(props map[string]string) map[string]string {
	out := make(map[string]string, len(props))
	if len(props) == 0 {
		return out
	}

	keys := make([]string, 0, len(props))
	for k := range props {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	// Pass 1: apply keys that needed normalization (e.g. mixed-case or padded)
	for _, k := range keys {
		norm := NormalizePropertyKey(k)
		if norm == "" || k == norm {
			continue
		}
		val := strings.TrimSpace(props[k])
		if existing, ok := out[norm]; !ok || (existing == "" && val != "") {
			out[norm] = val
		}
	}

	// Pass 2: already-normalized lowercase keys take precedence when non-empty
	for _, k := range keys {
		norm := NormalizePropertyKey(k)
		if norm == "" || k != norm {
			continue
		}
		val := strings.TrimSpace(props[k])
		if existing, ok := out[norm]; !ok || val != "" || existing == "" {
			out[norm] = val
		}
	}

	return out
}

func ParseProperties(raw string) map[string]string {
	out := make(map[string]string)
	if strings.TrimSpace(raw) == "" {
		return out
	}
	var generic map[string]any
	if err := json.Unmarshal([]byte(raw), &generic); err != nil {
		return out
	}
	rawProps := make(map[string]string, len(generic))
	for k, v := range generic {
		rawProps[k] = fmt.Sprintf("%v", v)
	}
	return NormalizeProperties(rawProps)
}

func MarshalProperties(props map[string]string) string {
	normalized := NormalizeProperties(props)
	if len(normalized) == 0 {
		return "{}"
	}
	b, err := json.Marshal(normalized)
	if err != nil {
		return "{}"
	}
	return string(b)
}

var wikiLinkDisplayRe = regexp.MustCompile(`\[\[entry:[^|\]]+\|([^\]]+)\]\]`)
var wikiLinkBareRe = regexp.MustCompile(`\[\[entry:([^\]]+)\]\]`)
var mdStripRe = regexp.MustCompile(`[#*_` + "`" + `>\[\]]+`)

func MakeExcerpt(md string, maxLen int) string {
	s := wikiLinkDisplayRe.ReplaceAllString(md, "$1")
	s = wikiLinkBareRe.ReplaceAllString(s, "")
	s = mdStripRe.ReplaceAllString(s, " ")
	fields := strings.Fields(s)
	joined := strings.Join(fields, " ")
	if len(joined) <= maxLen {
		return joined
	}
	return strings.TrimSpace(joined[:maxLen]) + "..."
}
