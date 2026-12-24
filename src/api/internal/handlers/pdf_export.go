package handlers

import (
	"bytes"
	"database/sql"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"codeberg.org/go-pdf/fpdf"

	"worldbuilding-app/api/internal/models"
)

var (
	pdfImgLineRe   = regexp.MustCompile(`^!\[([^\]]*)\]\(([^)]+)\)$`)
	pdfAssetPathRe = regexp.MustCompile(`/api/v1/assets/([a-zA-Z0-9_-]+)`)
	pdfTokenRe     = regexp.MustCompile(`(\[\[entry:[a-zA-Z0-9_-]+(?:\|[^\]]*)?\]\]|\*\*[^*]+\*\*|\*[^*]+\*|` + "`[^`]+`" + `)`)
	pdfWikiTokenRe = regexp.MustCompile(`^\[\[entry:([a-zA-Z0-9_-]+)(?:\|([^\]]*))?\]\]$`)
)

func resolveRequestOrigin(r *http.Request) string {
	if raw := strings.TrimSpace(r.URL.Query().Get("origin")); raw != "" {
		if u, err := url.Parse(raw); err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host != "" {
			return strings.TrimRight(u.Scheme+"://"+u.Host, "/")
		}
	}
	scheme := "http"
	if proto := strings.TrimSpace(r.Header.Get("X-Forwarded-Proto")); proto != "" {
		scheme = strings.Split(proto, ",")[0]
	} else if r.TLS != nil {
		scheme = "https"
	}
	host := r.Host
	if host == "" {
		host = "localhost:8080"
	}
	return scheme + "://" + host
}

func buildWorldURL(origin, worldID string) string {
	return fmt.Sprintf("%s/?world=%s", origin, url.QueryEscape(worldID))
}

func buildEntryURL(origin, worldID, entryID string) string {
	return fmt.Sprintf("%s/?world=%s&entry=%s", origin, url.QueryEscape(worldID), url.QueryEscape(entryID))
}

func buildJournalURL(origin, worldID, journalID string) string {
	return fmt.Sprintf("%s/?world=%s&journal=%s", origin, url.QueryEscape(worldID), url.QueryEscape(journalID))
}

type pdfLinkTarget struct {
	worldID       string
	origin        string
	internalLinks map[string]int
}

func (t pdfLinkTarget) writeEntryLink(
	pdf *fpdf.Fpdf,
	tr func(string) string,
	lineH float64,
	label string,
	entryID string,
	baseFont string,
	baseStyle string,
	baseSize float64,
) {
	if t.internalLinks != nil {
		if linkID, ok := t.internalLinks[entryID]; ok && linkID > 0 {
			pdf.SetFont(baseFont, "U", baseSize)
			pdf.SetTextColor(47, 79, 208)
			pdf.WriteLinkID(lineH, tr(label), linkID)
			return
		}
		// Target does not exist in this exported world: render as plain text without external URL.
		pdf.SetFont(baseFont, baseStyle, baseSize)
		pdf.SetTextColor(28, 25, 23)
		pdf.Write(lineH, tr(label))
		return
	}
	pdf.SetFont(baseFont, "U", baseSize)
	pdf.SetTextColor(47, 79, 208)
	pdf.WriteLinkString(lineH, tr(label), buildEntryURL(t.origin, t.worldID, entryID))
}

func (t pdfLinkTarget) addEntryRectLink(pdf *fpdf.Fpdf, x, y, w, h float64, entryID string) {
	if t.internalLinks != nil {
		if linkID, ok := t.internalLinks[entryID]; ok && linkID > 0 {
			pdf.Link(x, y, w, h, linkID)
		}
		return
	}
	pdf.LinkString(x, y, w, h, buildEntryURL(t.origin, t.worldID, entryID))
}

type pdfAssetResolver struct {
	lookupAsset func(assetID string) (*models.Asset, error)
	readBytes   func(asset *models.Asset) ([]byte, error)
}

func (s *Server) defaultPDFAssetResolver() pdfAssetResolver {
	return pdfAssetResolver{
		lookupAsset: s.fetchAsset,
		readBytes: func(asset *models.Asset) ([]byte, error) {
			diskPath := filepath.Join(s.Cfg.DataDir, "uploads", asset.WorldID, asset.Filename)
			return os.ReadFile(diskPath)
		},
	}
}

func (s *Server) exportEntryPDF(w http.ResponseWriter, r *http.Request) {
	entryID := r.PathValue("id")
	entry, err := s.fetchEntry(entryID)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "entry not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	var worldName string
	if err := s.DB.QueryRow(`SELECT name FROM worlds WHERE id = ?`, entry.WorldID).Scan(&worldName); err != nil {
		worldName = "Atlas Wiki"
	}

	origin := resolveRequestOrigin(r)
	ancestors := s.fetchAncestors(entry.ParentID)
	children := s.fetchChildren(entry.ID)
	outgoing := s.fetchOutgoingLinks(entry.ID)
	backlinks := s.fetchBacklinks(entry.ID)
	journalMentions := s.fetchJournalMentions(entry.ID)
	titleLookup := s.fetchWorldTitleLookup(entry.WorldID)

	pdf := newAtlasPDF(worldName, entry.Title)
	tr := pdf.UnicodeTranslatorFromDescriptor("")

	pdf.AddPage()

	// Breadcrumb line
	pdf.SetFont("Helvetica", "", 9)
	pdf.SetTextColor(100, 100, 108)
	pdf.Write(5, tr(worldName))
	for _, anc := range ancestors {
		pdf.SetTextColor(130, 130, 138)
		pdf.Write(5, tr("  >  "))
		pdf.SetTextColor(47, 79, 208)
		pdf.WriteLinkString(5, tr(anc.Title), buildEntryURL(origin, entry.WorldID, anc.ID))
	}
	pdf.Ln(7)

	// Main Document Title
	pdf.SetFont("Times", "B", 23)
	pdf.SetTextColor(24, 24, 27)
	pdf.MultiCell(0, 10, tr(entry.Title), "", "L", false)
	pdf.Ln(2)

	// Subtitle / metadata pills line
	updatedShort := entry.UpdatedAt
	if len(updatedShort) >= 10 {
		updatedShort = updatedShort[:10]
	}
	pdf.SetFont("Helvetica", "B", 8.5)
	pdf.SetTextColor(59, 91, 219)
	metaLine := fmt.Sprintf("%s   |   %s   |   Updated %s", strings.ToUpper(entry.Kind), capitalizeFirst(entry.Visibility), updatedShort)
	pdf.CellFormat(0, 6, tr(metaLine), "", 1, "L", false, 0, "")

	// Divider line
	y := pdf.GetY() + 2
	pdf.SetDrawColor(214, 211, 209)
	pdf.SetLineWidth(0.4)
	pdf.Line(20, y, 190, y)
	pdf.SetY(y + 5)

	// Properties Table (sorted keys)
	if len(entry.Properties) > 0 {
		keys := make([]string, 0, len(entry.Properties))
		for k := range entry.Properties {
			keys = append(keys, k)
		}
		sort.Strings(keys)

		pdf.SetDrawColor(226, 224, 220)
		pdf.SetLineWidth(0.2)
		for _, k := range keys {
			val := entry.Properties[k]
			if pdf.GetY() > 265 {
				pdf.AddPage()
			}
			pdf.SetFillColor(244, 243, 240)
			pdf.SetFont("Helvetica", "B", 9.5)
			pdf.SetTextColor(70, 68, 64)
			pdf.CellFormat(46, 7, tr("  "+k), "1", 0, "L", true, 0, "")

			pdf.SetFillColor(255, 255, 255)
			pdf.SetFont("Helvetica", "", 9.5)
			pdf.SetTextColor(28, 25, 23)
			pdf.CellFormat(124, 7, tr("  "+val), "1", 1, "L", true, 0, "")
		}
		pdf.Ln(6)
	}

	// Render Markdown Content
	s.renderMarkdownToPDF(pdf, tr, entry.ContentMD, entry.WorldID, origin, titleLookup)

	// Optional Attached Map preview + Pin Index
	if entry.MapAsset != nil {
		pins := s.fetchPinsForMapEntry(entry.ID)
		if pdf.GetY() > 205 {
			pdf.AddPage()
		} else {
			pdf.Ln(6)
		}
		drawSectionHeading(pdf, tr, "Attached Map: "+entry.Title)
		if rect, ok := s.embedAssetImageRect(pdf, entry.MapAsset, 170, 105); ok {
			if len(pins) > 0 {
				drawMapPinsOnPDF(pdf, rect, entry.WorldID, origin, pins)
			}
		} else {
			pdf.SetFont("Helvetica", "I", 9.5)
			pdf.SetTextColor(110, 108, 104)
			pdf.MultiCell(0, 5.5, tr("Map image format ("+entry.MapAsset.MimeType+") is viewable in the interactive web atlas."), "", "L", false)
			pdf.Ln(2)
		}
		if len(pins) > 0 {
			pdf.Ln(2)
			pdf.SetFont("Helvetica", "B", 9.5)
			pdf.SetTextColor(70, 68, 64)
			pdf.CellFormat(0, 6, tr(fmt.Sprintf("Map Pins (%d)", len(pins))), "", 1, "L", false, 0, "")
			for _, pin := range pins {
				if pdf.GetY() > 270 {
					pdf.AddPage()
				}
				pr, pg, pb := parseHexColor(pin.Color)
				dotY := pdf.GetY() + 2.75
				pdf.SetFillColor(pr, pg, pb)
				pdf.SetDrawColor(28, 25, 23)
				pdf.SetLineWidth(0.15)
				pdf.Circle(23.2, dotY, 1.15, "FD")
				pdf.SetLineWidth(0.2)
				pdf.SetX(26.2)

				if pin.TargetEntryID != nil && strings.TrimSpace(*pin.TargetEntryID) != "" {
					pdf.SetFont("Helvetica", "U", 9.5)
					pdf.SetTextColor(47, 79, 208)
					pdf.WriteLinkString(5.5, tr(pin.Label), buildEntryURL(origin, entry.WorldID, strings.TrimSpace(*pin.TargetEntryID)))
				} else {
					pdf.SetFont("Helvetica", "B", 9.5)
					pdf.SetTextColor(28, 25, 23)
					pdf.Write(5.5, tr(pin.Label))
				}
				pdf.SetFont("Helvetica", "", 8.5)
				pdf.SetTextColor(115, 112, 108)
				pdf.Write(5.5, tr(fmt.Sprintf("  [%s] (%.0f%%, %.0f%%)", pin.Category, pin.X*100, pin.Y*100)))
				pdf.Ln(5.5)
			}
		}
	}

	// Related Entries & References Appendix
	hasRelated := len(ancestors)+len(children)+len(outgoing)+len(backlinks)+len(journalMentions) > 0
	if hasRelated {
		if pdf.GetY() > 235 {
			pdf.AddPage()
		} else {
			pdf.Ln(8)
		}
		drawSectionHeading(pdf, tr, "Related Entries & References")
		renderRelatedEntryGroupPDF(pdf, tr, "Ancestors", entry.WorldID, origin, ancestors)
		renderRelatedEntryGroupPDF(pdf, tr, "Child Entries", entry.WorldID, origin, children)
		renderRelatedEntryGroupPDF(pdf, tr, "Outgoing Cross-References", entry.WorldID, origin, outgoing)
		renderRelatedEntryGroupPDF(pdf, tr, "Backlinks", entry.WorldID, origin, backlinks)
		renderJournalMentionsPDF(pdf, tr, entry.WorldID, origin, journalMentions)
	}

	// Live source link footer note
	pdf.Ln(5)
	pdf.SetFont("Helvetica", "I", 8.5)
	pdf.SetTextColor(110, 108, 104)
	pdf.Write(5, tr("Live entry: "))
	pdf.SetTextColor(47, 79, 208)
	liveURL := buildEntryURL(origin, entry.WorldID, entry.ID)
	pdf.WriteLinkString(5, tr(liveURL), liveURL)

	var buf bytes.Buffer
	if err := pdf.Output(&buf); err != nil {
		writeError(w, http.StatusInternalServerError, "pdf generation failed: "+err.Error())
		return
	}

	s.audit("export.pdf", "Exported entry as PDF", "entry_id", entry.ID, "title", entry.Title)

	filename := sanitizeFileName(entry.Title) + ".pdf"
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	_, _ = w.Write(buf.Bytes())
}

func (s *Server) exportJournalPDF(w http.ResponseWriter, r *http.Request) {
	journalID := r.PathValue("id")
	journal, err := s.fetchJournal(journalID)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "journal not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	var worldName string
	if err := s.DB.QueryRow(`SELECT name FROM worlds WHERE id = ?`, journal.WorldID).Scan(&worldName); err != nil {
		worldName = "Atlas Wiki"
	}

	origin := resolveRequestOrigin(r)
	titleLookup := s.fetchWorldTitleLookup(journal.WorldID)
	docTitle := fmt.Sprintf("Session #%d: %s", journal.SessionNum, journal.Title)

	pdf := newAtlasPDF(worldName, docTitle)
	tr := pdf.UnicodeTranslatorFromDescriptor("")
	pdf.AddPage()

	pdf.SetFont("Helvetica", "", 9)
	pdf.SetTextColor(100, 100, 108)
	pdf.CellFormat(0, 5, tr(worldName+"  >  Session Journal"), "", 1, "L", false, 0, "")
	pdf.Ln(2)

	pdf.SetFont("Times", "B", 22)
	pdf.SetTextColor(24, 24, 27)
	pdf.MultiCell(0, 10, tr(docTitle), "", "L", false)
	pdf.Ln(2)

	dateInfo := journal.RealDate
	if journal.InWorldDate != "" {
		dateInfo = journal.InWorldDate + "   |   " + journal.RealDate
	}
	pdf.SetFont("Helvetica", "B", 9)
	pdf.SetTextColor(59, 91, 219)
	pdf.CellFormat(0, 6, tr(dateInfo), "", 1, "L", false, 0, "")

	y := pdf.GetY() + 2
	pdf.SetDrawColor(214, 211, 209)
	pdf.SetLineWidth(0.4)
	pdf.Line(20, y, 190, y)
	pdf.SetY(y + 6)

	s.renderMarkdownToPDF(pdf, tr, journal.ContentMD, journal.WorldID, origin, titleLookup)

	if len(journal.Mentions) > 0 {
		if pdf.GetY() > 240 {
			pdf.AddPage()
		} else {
			pdf.Ln(8)
		}
		drawSectionHeading(pdf, tr, "Linked Wiki Entries")
		renderRelatedEntryGroupPDF(pdf, tr, "Mentioned in this Session", journal.WorldID, origin, journal.Mentions)
	}

	pdf.Ln(5)
	pdf.SetFont("Helvetica", "I", 8.5)
	pdf.SetTextColor(110, 108, 104)
	pdf.Write(5, tr("Live session: "))
	pdf.SetTextColor(47, 79, 208)
	liveURL := buildJournalURL(origin, journal.WorldID, journal.ID)
	pdf.WriteLinkString(5, tr(liveURL), liveURL)

	var buf bytes.Buffer
	if err := pdf.Output(&buf); err != nil {
		writeError(w, http.StatusInternalServerError, "pdf generation failed: "+err.Error())
		return
	}

	s.audit("export.pdf", "Exported journal as PDF", "journal_id", journal.ID, "title", journal.Title)

	filename := fmt.Sprintf("session-%03d-%s.pdf", journal.SessionNum, sanitizeFileName(journal.Title))
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	_, _ = w.Write(buf.Bytes())
}

func newAtlasPDF(worldName, docTitle string) *fpdf.Fpdf {
	pdf := fpdf.New("P", "mm", "A4", "")
	pdf.SetMargins(20, 20, 20)
	pdf.SetAutoPageBreak(true, 18)
	pdf.AliasNbPages("")
	pdf.SetTitle(docTitle, true)
	pdf.SetAuthor("Atlas Wiki", true)

	tr := pdf.UnicodeTranslatorFromDescriptor("")
	exportedOn := time.Now().Format("2006-01-02")

	pdf.SetHeaderFunc(func() {
		if pdf.PageNo() <= 1 {
			return
		}
		pdf.SetY(10)
		pdf.SetFont("Helvetica", "", 8.5)
		pdf.SetTextColor(125, 122, 118)
		pdf.CellFormat(110, 5, tr(worldName+"  -  "+docTitle), "", 0, "L", false, 0, "")
		pdf.CellFormat(60, 5, tr("Atlas Wiki"), "", 1, "R", false, 0, "")
		pdf.SetDrawColor(230, 228, 224)
		pdf.SetLineWidth(0.2)
		pdf.Line(20, 16, 190, 16)
		pdf.SetY(20)
	})

	pdf.SetFooterFunc(func() {
		pdf.SetY(-13)
		pdf.SetDrawColor(230, 228, 224)
		pdf.SetLineWidth(0.2)
		pdf.Line(20, pdf.GetY()-2, 190, pdf.GetY()-2)
		pdf.SetFont("Helvetica", "", 8)
		pdf.SetTextColor(125, 122, 118)
		pdf.CellFormat(90, 5, tr("Exported from Atlas Wiki on "+exportedOn), "", 0, "L", false, 0, "")
		pdf.CellFormat(80, 5, fmt.Sprintf("Page %d / {nb}", pdf.PageNo()), "", 0, "R", false, 0, "")
	})

	return pdf
}

func drawSectionHeading(pdf *fpdf.Fpdf, tr func(string) string, title string) {
	pdf.SetFont("Helvetica", "B", 12)
	pdf.SetTextColor(35, 34, 32)
	pdf.CellFormat(0, 7, tr(title), "", 1, "L", false, 0, "")
	y := pdf.GetY()
	pdf.SetDrawColor(59, 91, 219)
	pdf.SetLineWidth(0.45)
	pdf.Line(20, y, 56, y)
	pdf.SetDrawColor(224, 222, 218)
	pdf.SetLineWidth(0.2)
	pdf.Line(56, y, 190, y)
	pdf.SetY(y + 4)
}

func (s *Server) renderMarkdownToPDF(
	pdf *fpdf.Fpdf,
	tr func(string) string,
	md string,
	worldID string,
	origin string,
	titleLookup map[string]string,
) {
	s.renderMarkdownToPDFWithOptions(
		pdf,
		tr,
		md,
		pdfLinkTarget{worldID: worldID, origin: origin},
		s.defaultPDFAssetResolver(),
		titleLookup,
	)
}

func (s *Server) renderMarkdownToPDFWithOptions(
	pdf *fpdf.Fpdf,
	tr func(string) string,
	md string,
	links pdfLinkTarget,
	assets pdfAssetResolver,
	titleLookup map[string]string,
) {
	lines := strings.Split(strings.ReplaceAll(strings.ReplaceAll(md, "\r\n", "\n"), "\u00A0", " "), "\n")
	inCode := false
	var codeBuf []string

	flushCode := func() {
		if len(codeBuf) == 0 {
			return
		}
		pdf.SetFillColor(245, 245, 244)
		pdf.SetDrawColor(225, 224, 220)
		pdf.SetFont("Courier", "", 9)
		pdf.SetTextColor(40, 40, 44)
		pdf.MultiCell(170, 5, tr(strings.Join(codeBuf, "\n")), "1", "L", true)
		pdf.Ln(3)
		codeBuf = nil
	}

	for _, rawLine := range lines {
		trimmed := strings.TrimSpace(rawLine)

		if strings.HasPrefix(trimmed, "```") {
			if !inCode {
				inCode = true
				codeBuf = nil
			} else {
				flushCode()
				inCode = false
			}
			continue
		}
		if inCode {
			codeBuf = append(codeBuf, rawLine)
			continue
		}

		if trimmed == "" {
			pdf.Ln(3)
			continue
		}

		if strings.HasPrefix(trimmed, "---") && strings.Trim(trimmed, "-") == "" {
			y := pdf.GetY() + 2
			pdf.SetDrawColor(220, 218, 214)
			pdf.SetLineWidth(0.3)
			pdf.Line(20, y, 190, y)
			pdf.SetY(y + 4)
			continue
		}

		// Headings
		if strings.HasPrefix(trimmed, "### ") {
			if pdf.GetY() > 260 {
				pdf.AddPage()
			}
			pdf.Ln(2)
			pdf.SetFont("Times", "B", 13)
			pdf.SetTextColor(32, 30, 28)
			pdf.MultiCell(0, 6.5, tr(stripMarkdownInline(strings.TrimPrefix(trimmed, "### "), titleLookup)), "", "L", false)
			pdf.Ln(1.5)
			continue
		}
		if strings.HasPrefix(trimmed, "## ") {
			if pdf.GetY() > 256 {
				pdf.AddPage()
			}
			pdf.Ln(3)
			pdf.SetFont("Times", "B", 15.5)
			pdf.SetTextColor(28, 25, 23)
			pdf.MultiCell(0, 7.5, tr(stripMarkdownInline(strings.TrimPrefix(trimmed, "## "), titleLookup)), "", "L", false)
			pdf.Ln(1.5)
			continue
		}
		if strings.HasPrefix(trimmed, "# ") {
			if pdf.GetY() > 252 {
				pdf.AddPage()
			}
			pdf.Ln(4)
			pdf.SetFont("Times", "B", 18)
			pdf.SetTextColor(24, 24, 27)
			pdf.MultiCell(0, 8.5, tr(stripMarkdownInline(strings.TrimPrefix(trimmed, "# "), titleLookup)), "", "L", false)
			pdf.Ln(2)
			continue
		}

		// Standalone Image ![alt](url)
		if m := pdfImgLineRe.FindStringSubmatch(trimmed); len(m) == 3 {
			if am := pdfAssetPathRe.FindStringSubmatch(m[2]); len(am) == 2 {
				if asset, err := assets.lookupAsset(am[1]); err == nil && asset != nil {
					if pdf.GetY() > 205 {
						pdf.AddPage()
					}
					if _, ok := embedAssetImageRectWithResolver(pdf, asset, assets, 155, 95); ok {
						pdf.Ln(3)
					}
				}
			}
			continue
		}

		// Blockquote
		if strings.HasPrefix(trimmed, ">") {
			quoteText := strings.TrimSpace(strings.TrimPrefix(trimmed, ">"))
			startY := pdf.GetY()
			pdf.SetLeftMargin(26)
			pdf.SetX(26)
			pdf.SetFont("Times", "I", 11)
			pdf.SetTextColor(82, 78, 74)
			writeInlineRichPDF(pdf, tr, quoteText, links, titleLookup, 6, "Times", "I", 11)
			pdf.Ln(6)
			endY := pdf.GetY()
			pdf.SetLeftMargin(20)
			pdf.SetDrawColor(59, 91, 219)
			pdf.SetLineWidth(0.9)
			pdf.Line(22, startY+0.5, 22, endY-0.5)
			continue
		}

		// Bullet list item
		if strings.HasPrefix(trimmed, "- ") || strings.HasPrefix(trimmed, "* ") {
			itemText := strings.TrimSpace(trimmed[2:])
			pdf.SetLeftMargin(26)
			pdf.SetX(22)
			pdf.SetFont("Helvetica", "B", 11)
			pdf.SetTextColor(59, 91, 219)
			pdf.Write(6, tr("- "))
			pdf.SetX(26)
			writeInlineRichPDF(pdf, tr, itemText, links, titleLookup, 6, "Times", "", 11.5)
			pdf.Ln(6.2)
			pdf.SetLeftMargin(20)
			continue
		}

		// Numbered list item
		if dotIdx := strings.Index(trimmed, ". "); dotIdx > 0 && dotIdx <= 3 && isDigits(trimmed[:dotIdx]) {
			prefix := trimmed[:dotIdx+2]
			itemText := strings.TrimSpace(trimmed[dotIdx+2:])
			pdf.SetLeftMargin(28)
			pdf.SetX(21)
			pdf.SetFont("Helvetica", "B", 10)
			pdf.SetTextColor(59, 91, 219)
			pdf.Write(6, tr(prefix))
			pdf.SetX(28)
			writeInlineRichPDF(pdf, tr, itemText, links, titleLookup, 6, "Times", "", 11.5)
			pdf.Ln(6.2)
			pdf.SetLeftMargin(20)
			continue
		}

		// Standard paragraph
		writeInlineRichPDF(pdf, tr, trimmed, links, titleLookup, 6.2, "Times", "", 11.5)
		pdf.Ln(6.8)
	}

	if inCode {
		flushCode()
	}
}

func writeInlineRichPDF(
	pdf *fpdf.Fpdf,
	tr func(string) string,
	text string,
	links pdfLinkTarget,
	titleLookup map[string]string,
	lineH float64,
	baseFont string,
	baseStyle string,
	baseSize float64,
) {
	indices := pdfTokenRe.FindAllStringIndex(text, -1)
	cursor := 0
	for _, idx := range indices {
		if idx[0] > cursor {
			pdf.SetFont(baseFont, baseStyle, baseSize)
			pdf.SetTextColor(28, 25, 23)
			pdf.Write(lineH, tr(text[cursor:idx[0]]))
		}
		tok := text[idx[0]:idx[1]]
		if wm := pdfWikiTokenRe.FindStringSubmatch(tok); len(wm) >= 2 {
			targetID := wm[1]
			label := ""
			if len(wm) >= 3 {
				label = strings.TrimSpace(wm[2])
			}
			if label == "" {
				if found, ok := titleLookup[targetID]; ok {
					label = found
				} else {
					label = targetID
				}
			}
			links.writeEntryLink(pdf, tr, lineH, label, targetID, baseFont, baseStyle, baseSize)
		} else if strings.HasPrefix(tok, "**") && strings.HasSuffix(tok, "**") {
			pdf.SetFont(baseFont, "B", baseSize)
			pdf.SetTextColor(24, 24, 27)
			pdf.Write(lineH, tr(tok[2:len(tok)-2]))
		} else if strings.HasPrefix(tok, "*") && strings.HasSuffix(tok, "*") {
			pdf.SetFont(baseFont, "I", baseSize)
			pdf.SetTextColor(28, 25, 23)
			pdf.Write(lineH, tr(tok[1:len(tok)-1]))
		} else if strings.HasPrefix(tok, "`") && strings.HasSuffix(tok, "`") {
			pdf.SetFont("Courier", "", baseSize-1.5)
			pdf.SetTextColor(68, 64, 60)
			pdf.Write(lineH, tr(tok[1:len(tok)-1]))
		}
		cursor = idx[1]
	}
	if cursor < len(text) {
		pdf.SetFont(baseFont, baseStyle, baseSize)
		pdf.SetTextColor(28, 25, 23)
		pdf.Write(lineH, tr(text[cursor:]))
	}
}

type pdfImageRect struct {
	x float64
	y float64
	w float64
	h float64
}

func (s *Server) embedAssetImageRect(pdf *fpdf.Fpdf, asset *models.Asset, maxW, maxH float64) (pdfImageRect, bool) {
	return embedAssetImageRectWithResolver(pdf, asset, s.defaultPDFAssetResolver(), maxW, maxH)
}

func embedAssetImageRectWithResolver(
	pdf *fpdf.Fpdf,
	asset *models.Asset,
	assets pdfAssetResolver,
	maxW, maxH float64,
) (pdfImageRect, bool) {
	imgType := fpdfImageType(asset.MimeType, asset.Filename)
	if imgType == "" {
		return pdfImageRect{}, false
	}
	opt := fpdf.ImageOptions{ImageType: imgType, ReadDpi: true}
	name := "asset-" + asset.ID
	info := pdf.GetImageInfo(name)
	if info == nil {
		data, err := assets.readBytes(asset)
		if err != nil {
			return pdfImageRect{}, false
		}
		info = pdf.RegisterImageOptionsReader(name, opt, bytes.NewReader(data))
	}
	if info == nil || pdf.Err() {
		return pdfImageRect{}, false
	}

	w := info.Width()
	h := info.Height()
	if w <= 0 || h <= 0 {
		return pdfImageRect{}, false
	}
	scale := maxW / w
	if h*scale > maxH {
		scale = maxH / h
	}
	drawW := w * scale
	drawH := h * scale

	if pdf.GetY()+drawH > 274 {
		pdf.AddPage()
	}
	x := 20 + (170-drawW)/2
	y := pdf.GetY() + 1
	pdf.ImageOptions(name, x, y, drawW, drawH, false, opt, 0, "")
	pdf.SetY(y + drawH + 3)
	return pdfImageRect{x: x, y: y, w: drawW, h: drawH}, true
}

func drawMapPinsOnPDF(pdf *fpdf.Fpdf, rect pdfImageRect, worldID, origin string, pins []models.MapPin) {
	drawMapPinsOnPDFWithLinks(pdf, rect, pdfLinkTarget{worldID: worldID, origin: origin}, pins)
}

func drawMapPinsOnPDFWithLinks(pdf *fpdf.Fpdf, rect pdfImageRect, links pdfLinkTarget, pins []models.MapPin) {
	const (
		outerRadius = 2.15
		innerRadius = 1.55
		hitRadius   = 2.8
	)

	savedY := pdf.GetY()
	for _, pin := range pins {
		px := rect.x + clamp01(pin.X)*rect.w
		py := rect.y + clamp01(pin.Y)*rect.h
		r, g, b := parseHexColor(pin.Color)

		// White halo with subtle dark outline for high contrast on any map background
		pdf.SetFillColor(255, 255, 255)
		pdf.SetDrawColor(28, 25, 23)
		pdf.SetLineWidth(0.25)
		pdf.Circle(px, py, outerRadius, "FD")

		// Inner colored pin dot
		pdf.SetFillColor(r, g, b)
		pdf.Circle(px, py, innerRadius, "F")

		if pin.TargetEntryID != nil && strings.TrimSpace(*pin.TargetEntryID) != "" {
			links.addEntryRectLink(pdf, px-hitRadius, py-hitRadius, hitRadius*2, hitRadius*2, strings.TrimSpace(*pin.TargetEntryID))
		}
	}
	pdf.SetLineWidth(0.2)
	pdf.SetY(savedY)
}

func parseHexColor(raw string) (int, int, int) {
	s := strings.TrimPrefix(strings.TrimSpace(raw), "#")
	if len(s) == 3 {
		s = string([]byte{s[0], s[0], s[1], s[1], s[2], s[2]})
	}
	if len(s) != 6 {
		return 59, 130, 246
	}
	r, err1 := strconv.ParseUint(s[0:2], 16, 8)
	g, err2 := strconv.ParseUint(s[2:4], 16, 8)
	b, err3 := strconv.ParseUint(s[4:6], 16, 8)
	if err1 != nil || err2 != nil || err3 != nil {
		return 59, 130, 246
	}
	return int(r), int(g), int(b)
}

func fpdfImageType(mimeType, filename string) string {
	m := strings.ToLower(mimeType)
	ext := strings.ToLower(filepath.Ext(filename))
	switch {
	case strings.Contains(m, "png") || ext == ".png":
		return "PNG"
	case strings.Contains(m, "jpeg") || strings.Contains(m, "jpg") || ext == ".jpg" || ext == ".jpeg":
		return "JPG"
	case strings.Contains(m, "gif") || ext == ".gif":
		return "GIF"
	default:
		return ""
	}
}

func renderRelatedEntryGroupPDF(
	pdf *fpdf.Fpdf,
	tr func(string) string,
	groupTitle string,
	worldID string,
	origin string,
	items []models.EntrySummary,
) {
	if len(items) == 0 {
		return
	}
	if pdf.GetY() > 260 {
		pdf.AddPage()
	}
	pdf.SetFont("Helvetica", "B", 9.5)
	pdf.SetTextColor(90, 86, 82)
	pdf.CellFormat(0, 6, tr(fmt.Sprintf("%s (%d)", strings.ToUpper(groupTitle), len(items))), "", 1, "L", false, 0, "")

	for _, item := range items {
		if pdf.GetY() > 268 {
			pdf.AddPage()
		}
		pdf.SetFont("Helvetica", "B", 10)
		pdf.SetTextColor(47, 79, 208)
		pdf.WriteLinkString(5.5, tr(item.Title), buildEntryURL(origin, worldID, item.ID))

		pdf.SetFont("Helvetica", "", 8.5)
		pdf.SetTextColor(115, 112, 108)
		pdf.Write(5.5, tr("  ("+item.Kind+")"))
		pdf.Ln(5.2)

		if strings.TrimSpace(item.Excerpt) != "" {
			pdf.SetFont("Times", "", 9.5)
			pdf.SetTextColor(85, 82, 78)
			pdf.MultiCell(166, 4.6, tr(item.Excerpt), "", "L", false)
		}
		pdf.Ln(1.5)
	}
	pdf.Ln(2)
}

func renderJournalMentionsPDF(
	pdf *fpdf.Fpdf,
	tr func(string) string,
	worldID string,
	origin string,
	items []models.JournalSummary,
) {
	if len(items) == 0 {
		return
	}
	if pdf.GetY() > 260 {
		pdf.AddPage()
	}
	pdf.SetFont("Helvetica", "B", 9.5)
	pdf.SetTextColor(90, 86, 82)
	pdf.CellFormat(0, 6, tr(fmt.Sprintf("SESSION JOURNAL MENTIONS (%d)", len(items))), "", 1, "L", false, 0, "")

	for _, j := range items {
		if pdf.GetY() > 268 {
			pdf.AddPage()
		}
		label := fmt.Sprintf("Session #%d: %s", j.SessionNum, j.Title)
		pdf.SetFont("Helvetica", "B", 10)
		pdf.SetTextColor(47, 79, 208)
		pdf.WriteLinkString(5.5, tr(label), buildJournalURL(origin, worldID, j.ID))

		dateLabel := j.RealDate
		if j.InWorldDate != "" {
			dateLabel = j.InWorldDate + " (" + j.RealDate + ")"
		}
		pdf.SetFont("Helvetica", "", 8.5)
		pdf.SetTextColor(115, 112, 108)
		pdf.Write(5.5, tr("  - "+dateLabel))
		pdf.Ln(6)
	}
}

func (s *Server) fetchWorldTitleLookup(worldID string) map[string]string {
	out := make(map[string]string)
	rows, err := s.DB.Query(`SELECT id, title FROM entries WHERE world_id = ?`, worldID)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id, title string
		if err := rows.Scan(&id, &title); err == nil {
			out[id] = title
		}
	}
	return out
}

func stripMarkdownInline(s string, titleLookup map[string]string) string {
	res := exportLinkRe.ReplaceAllStringFunc(s, func(match string) string {
		sub := exportLinkRe.FindStringSubmatch(match)
		if len(sub) >= 3 && strings.TrimSpace(sub[2]) != "" {
			return strings.TrimSpace(sub[2])
		}
		if len(sub) >= 2 {
			if title, ok := titleLookup[sub[1]]; ok {
				return title
			}
		}
		return match
	})
	res = strings.ReplaceAll(res, "**", "")
	res = strings.ReplaceAll(res, "*", "")
	res = strings.ReplaceAll(res, "`", "")
	return res
}

func isDigits(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

func capitalizeFirst(s string) string {
	if s == "" {
		return ""
	}
	return strings.ToUpper(s[:1]) + strings.ToLower(s[1:])
}
