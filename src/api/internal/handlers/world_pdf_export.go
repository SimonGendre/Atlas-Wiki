package handlers

import (
	"bytes"
	"database/sql"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"codeberg.org/go-pdf/fpdf"

	"worldbuilding-app/api/internal/models"
)

type worldPDFEntryNode struct {
	Entry     models.Entry
	Depth     int
	Ancestors []models.Entry
}

type worldPDFSnapshot struct {
	World          models.World
	TreeNodes      []worldPDFEntryNode
	Journals       []models.Journal
	PinsByMapEntry map[string][]models.MapPin
	AssetsByID     map[string]*models.Asset
	TitleLookup    map[string]string
	MapCount       int
}

func (s *Server) exportWorldPDF(w http.ResponseWriter, r *http.Request) {
	worldID := r.PathValue("id")
	snap, err := s.loadWorldPDFSnapshot(worldID)
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "world not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	origin := resolveRequestOrigin(r)
	worldRootURL := buildWorldURL(origin, snap.World.ID)

	// Cache raw asset bytes in memory so both layout passes avoid redundant disk I/O.
	bytesCache := make(map[string][]byte)
	assets := pdfAssetResolver{
		lookupAsset: func(assetID string) (*models.Asset, error) {
			if a, ok := snap.AssetsByID[assetID]; ok {
				return a, nil
			}
			return nil, sql.ErrNoRows
		},
		readBytes: func(asset *models.Asset) ([]byte, error) {
			if b, ok := bytesCache[asset.ID]; ok {
				return b, nil
			}
			diskPath := filepath.Join(s.Cfg.DataDir, "uploads", asset.WorldID, asset.Filename)
			b, err := os.ReadFile(diskPath)
			if err != nil {
				return nil, err
			}
			bytesCache[asset.ID] = b
			return b, nil
		},
	}

	// Pass 1: compute exact page numbers for every entry and journal with identical TOC layout.
	_, entryPages, journalPages, journalsSectionPage := s.renderWorldPDFPass(
		snap,
		worldRootURL,
		assets,
		nil,
		nil,
		0,
	)

	// Pass 2: render final PDF with exact page numbers and clickable internal links in TOC + body.
	pdf, _, _, _ := s.renderWorldPDFPass(
		snap,
		worldRootURL,
		assets,
		entryPages,
		journalPages,
		journalsSectionPage,
	)

	var buf bytes.Buffer
	if err := pdf.Output(&buf); err != nil {
		writeError(w, http.StatusInternalServerError, "pdf generation failed: "+err.Error())
		return
	}

	s.audit("export.world_pdf", "Exported entire world as PDF",
		"world_id", snap.World.ID,
		"entries", len(snap.TreeNodes),
		"journals", len(snap.Journals),
		"pages", pdf.PageNo(),
	)

	filename := sanitizeFileName(snap.World.Name) + ".pdf"
	w.Header().Set("Content-Type", "application/pdf")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	_, _ = w.Write(buf.Bytes())
}

func (s *Server) loadWorldPDFSnapshot(worldID string) (*worldPDFSnapshot, error) {
	var world models.World
	err := s.DB.QueryRow(`
		SELECT id, name, slug, description, created_at, updated_at
		FROM worlds
		WHERE id = ?
	`, worldID).Scan(&world.ID, &world.Name, &world.Slug, &world.Description, &world.CreatedAt, &world.UpdatedAt)
	if err != nil {
		return nil, err
	}

	// Load all assets for this world upfront.
	assetsByID := make(map[string]*models.Asset)
	assetRows, err := s.DB.Query(`
		SELECT id, world_id, filename, mime_type, width, height, size_bytes, created_at
		FROM assets
		WHERE world_id = ?
	`, worldID)
	if err != nil {
		return nil, err
	}
	for assetRows.Next() {
		var a models.Asset
		if err := assetRows.Scan(&a.ID, &a.WorldID, &a.Filename, &a.MimeType, &a.Width, &a.Height, &a.SizeBytes, &a.CreatedAt); err != nil {
			_ = assetRows.Close()
			return nil, err
		}
		a.URL = "/api/v1/assets/" + a.ID
		copyA := a
		assetsByID[a.ID] = &copyA
	}
	if err := assetRows.Err(); err != nil {
		_ = assetRows.Close()
		return nil, err
	}
	_ = assetRows.Close()

	// Load all entries ordered identically to the Wiki Tree.
	entryRows, err := s.DB.Query(`
		SELECT id, world_id, parent_id, sort_order, title, kind, map_asset_id, content_md, properties, visibility, created_at, updated_at
		FROM entries
		WHERE world_id = ?
		ORDER BY sort_order ASC, title COLLATE NOCASE ASC
	`, worldID)
	if err != nil {
		return nil, err
	}
	allEntries := make([]models.Entry, 0)
	entriesByID := make(map[string]models.Entry)
	titleLookup := make(map[string]string)
	mapCount := 0
	for entryRows.Next() {
		var e models.Entry
		var parentID, mapAssetID sql.NullString
		var rawProps string
		if err := entryRows.Scan(
			&e.ID, &e.WorldID, &parentID, &e.SortOrder, &e.Title, &e.Kind,
			&mapAssetID, &e.ContentMD, &rawProps, &e.Visibility, &e.CreatedAt, &e.UpdatedAt,
		); err != nil {
			_ = entryRows.Close()
			return nil, err
		}
		if parentID.Valid {
			p := parentID.String
			e.ParentID = &p
		}
		if mapAssetID.Valid {
			m := mapAssetID.String
			e.MapAssetID = &m
			if a, ok := assetsByID[m]; ok {
				e.MapAsset = a
				mapCount++
			}
		}
		e.Properties = models.ParseProperties(rawProps)
		allEntries = append(allEntries, e)
		entriesByID[e.ID] = e
		titleLookup[e.ID] = e.Title
	}
	if err := entryRows.Err(); err != nil {
		_ = entryRows.Close()
		return nil, err
	}
	_ = entryRows.Close()

	// Load all map pins grouped by map_entry_id.
	pinsByMapEntry := make(map[string][]models.MapPin)
	pinRows, err := s.DB.Query(`
		SELECT id, world_id, map_entry_id, target_entry_id, label, x, y, category, color, icon, visibility, created_at
		FROM map_pins
		WHERE world_id = ?
		ORDER BY created_at ASC
	`, worldID)
	if err != nil {
		return nil, err
	}
	for pinRows.Next() {
		p, err := scanMapPin(pinRows)
		if err != nil {
			_ = pinRows.Close()
			return nil, err
		}
		pinsByMapEntry[p.MapEntryID] = append(pinsByMapEntry[p.MapEntryID], p)
	}
	if err := pinRows.Err(); err != nil {
		_ = pinRows.Close()
		return nil, err
	}
	_ = pinRows.Close()

	// Load all journals chronologically ascending (Session #1 -> latest).
	journalRows, err := s.DB.Query(`
		SELECT id, world_id, session_num, title, real_date, in_world_date, content_md, visibility, created_at, updated_at
		FROM journals
		WHERE world_id = ?
		ORDER BY session_num ASC, real_date ASC
	`, worldID)
	if err != nil {
		return nil, err
	}
	journals := make([]models.Journal, 0)
	for journalRows.Next() {
		j, err := scanJournal(journalRows)
		if err != nil {
			_ = journalRows.Close()
			return nil, err
		}
		journals = append(journals, j)
	}
	if err := journalRows.Err(); err != nil {
		_ = journalRows.Close()
		return nil, err
	}
	_ = journalRows.Close()

	treeNodes := buildWorldPDFTreeOrder(allEntries, entriesByID)

	return &worldPDFSnapshot{
		World:          world,
		TreeNodes:      treeNodes,
		Journals:       journals,
		PinsByMapEntry: pinsByMapEntry,
		AssetsByID:     assetsByID,
		TitleLookup:    titleLookup,
		MapCount:       mapCount,
	}, nil
}

func buildWorldPDFTreeOrder(allEntries []models.Entry, entriesByID map[string]models.Entry) []worldPDFEntryNode {
	childrenByParent := make(map[string][]models.Entry)
	roots := make([]models.Entry, 0)

	for _, e := range allEntries {
		if e.ParentID == nil || strings.TrimSpace(*e.ParentID) == "" {
			roots = append(roots, e)
			continue
		}
		pid := strings.TrimSpace(*e.ParentID)
		if _, exists := entriesByID[pid]; !exists || pid == e.ID {
			roots = append(roots, e)
			continue
		}
		childrenByParent[pid] = append(childrenByParent[pid], e)
	}

	out := make([]worldPDFEntryNode, 0, len(allEntries))
	visited := make(map[string]bool, len(allEntries))

	var walk func(entry models.Entry, depth int, ancestors []models.Entry)
	walk = func(entry models.Entry, depth int, ancestors []models.Entry) {
		if visited[entry.ID] {
			return
		}
		visited[entry.ID] = true
		ancCopy := make([]models.Entry, len(ancestors))
		copy(ancCopy, ancestors)
		out = append(out, worldPDFEntryNode{
			Entry:     entry,
			Depth:     depth,
			Ancestors: ancCopy,
		})
		nextAnc := append(ancCopy, entry)
		for _, child := range childrenByParent[entry.ID] {
			walk(child, depth+1, nextAnc)
		}
	}

	for _, root := range roots {
		walk(root, 0, nil)
	}
	// Safety sweep in case of disconnected parent cycles so every entry is exported.
	for _, e := range allEntries {
		if !visited[e.ID] {
			walk(e, 0, nil)
		}
	}
	return out
}

func newWorldBookPDF(worldName string) *fpdf.Fpdf {
	pdf := fpdf.New("P", "mm", "A4", "")
	pdf.SetMargins(20, 20, 20)
	pdf.SetAutoPageBreak(true, 18)
	pdf.AliasNbPages("")
	pdf.SetTitle(worldName, true)

	tr := pdf.UnicodeTranslatorFromDescriptor("")

	pdf.SetHeaderFunc(func() {
		if pdf.PageNo() <= 1 {
			return
		}
		pdf.SetY(10)
		pdf.SetFont("Helvetica", "", 8.5)
		pdf.SetTextColor(125, 122, 118)
		pdf.CellFormat(170, 5, tr(worldName), "", 1, "L", false, 0, "")
		pdf.SetDrawColor(230, 228, 224)
		pdf.SetLineWidth(0.2)
		pdf.Line(20, 16, 190, 16)
		pdf.SetY(20)
	})

	pdf.SetFooterFunc(func() {
		if pdf.PageNo() <= 1 {
			return
		}
		pdf.SetY(-13)
		pdf.SetDrawColor(230, 228, 224)
		pdf.SetLineWidth(0.2)
		pdf.Line(20, pdf.GetY()-2, 190, pdf.GetY()-2)
		pdf.SetFont("Helvetica", "", 8)
		pdf.SetTextColor(125, 122, 118)
		pdf.CellFormat(100, 5, tr(worldName), "", 0, "L", false, 0, "")
		pdf.CellFormat(70, 5, fmt.Sprintf("Page %d / {nb}", pdf.PageNo()), "", 0, "R", false, 0, "")
	})

	return pdf
}

func (s *Server) renderWorldPDFPass(
	snap *worldPDFSnapshot,
	worldRootURL string,
	assets pdfAssetResolver,
	tocEntryPages map[string]int,
	tocJournalPages map[string]int,
	tocJournalsSectionPage int,
) (*fpdf.Fpdf, map[string]int, map[string]int, int) {
	pdf := newWorldBookPDF(snap.World.Name)
	tr := pdf.UnicodeTranslatorFromDescriptor("")

	// Pre-allocate internal link IDs for every entry, the Journals section, and every journal.
	entryLinks := make(map[string]int, len(snap.TreeNodes))
	for _, node := range snap.TreeNodes {
		entryLinks[node.Entry.ID] = pdf.AddLink()
	}
	journalsSectionLink := 0
	journalLinks := make(map[string]int, len(snap.Journals))
	if len(snap.Journals) > 0 {
		journalsSectionLink = pdf.AddLink()
		for _, j := range snap.Journals {
			journalLinks[j.ID] = pdf.AddLink()
		}
	}

	internalLinkMode := pdfLinkTarget{
		worldID:       snap.World.ID,
		internalLinks: entryLinks,
	}

	recordedEntryPages := make(map[string]int, len(snap.TreeNodes))
	recordedJournalPages := make(map[string]int, len(snap.Journals))
	recordedJournalsSectionPage := 0

	// 1. Cover Page (contains the ONLY reference to the source site: root of the world)
	renderWorldCoverPage(pdf, tr, snap, worldRootURL)

	// Empty world guard
	if len(snap.TreeNodes) == 0 && len(snap.Journals) == 0 {
		pdf.AddPage()
		pdf.SetFont("Times", "I", 12)
		pdf.SetTextColor(100, 98, 94)
		pdf.MultiCell(0, 7, tr("This world does not contain any wiki entries or session journals yet."), "", "L", false)
		return pdf, recordedEntryPages, recordedJournalPages, recordedJournalsSectionPage
	}

	// 2. Table of Contents (structured as the WikiTree, with Session Journals at the end)
	renderWorldTOC(
		pdf,
		tr,
		snap,
		entryLinks,
		journalsSectionLink,
		journalLinks,
		tocEntryPages,
		tocJournalPages,
		tocJournalsSectionPage,
	)

	// 3. Wiki Entries in WikiTree Order (headings for entries, internal links only, no Related Entries appendix)
	for i, node := range snap.TreeNodes {
		entry := node.Entry
		if i == 0 || node.Depth == 0 {
			pdf.AddPage()
		} else if pdf.GetY() > 232 {
			pdf.AddPage()
		} else {
			pdf.Ln(8)
			sepY := pdf.GetY()
			pdf.SetDrawColor(232, 230, 226)
			pdf.SetLineWidth(0.25)
			pdf.Line(20, sepY, 190, sepY)
			pdf.SetY(sepY + 6)
		}

		recordedEntryPages[entry.ID] = pdf.PageNo()
		pdf.SetLink(entryLinks[entry.ID], pdf.GetY(), pdf.PageNo())
		pdf.Bookmark(tr(entry.Title), min(node.Depth, 8), -1)

		// Ancestor breadcrumb trail using internal document links only
		if len(node.Ancestors) > 0 {
			pdf.SetFont("Helvetica", "", 8.5)
			for idx, anc := range node.Ancestors {
				if idx > 0 {
					pdf.SetTextColor(140, 138, 134)
					pdf.Write(4.8, tr("  >  "))
				}
				internalLinkMode.writeEntryLink(pdf, tr, 4.8, anc.Title, anc.ID, "Helvetica", "", 8.5)
			}
			pdf.Ln(5.5)
		}

		// Entry Heading scaled by WikiTree depth
		headingSize := 21.0
		lineH := 9.2
		switch {
		case node.Depth == 1:
			headingSize = 17.5
			lineH = 8.0
		case node.Depth == 2:
			headingSize = 15.0
			lineH = 7.0
		case node.Depth >= 3:
			headingSize = 13.5
			lineH = 6.5
		}
		pdf.SetFont("Times", "B", headingSize)
		pdf.SetTextColor(24, 24, 27)
		pdf.MultiCell(0, lineH, tr(entry.Title), "", "L", false)
		pdf.Ln(1)

		// Compact entry kind + visibility metadata
		pdf.SetFont("Helvetica", "B", 8)
		pdf.SetTextColor(59, 91, 219)
		metaLine := fmt.Sprintf("%s   |   %s", strings.ToUpper(entry.Kind), capitalizeFirst(entry.Visibility))
		pdf.CellFormat(0, 5.2, tr(metaLine), "", 1, "L", false, 0, "")

		// Heading underline divider
		y := pdf.GetY() + 1.5
		if node.Depth == 0 {
			pdf.SetDrawColor(59, 91, 219)
			pdf.SetLineWidth(0.55)
			pdf.Line(20, y, 64, y)
			pdf.SetDrawColor(214, 211, 209)
			pdf.SetLineWidth(0.25)
			pdf.Line(64, y, 190, y)
		} else {
			pdf.SetDrawColor(220, 218, 214)
			pdf.SetLineWidth(0.3)
			pdf.Line(20, y, 190, y)
		}
		pdf.SetY(y + 4.5)

		// Entry Properties Table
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
			pdf.Ln(5)
		}

		// Markdown Body (all [[wikilinks]] point internally to headings inside this PDF)
		if strings.TrimSpace(entry.ContentMD) != "" {
			s.renderMarkdownToPDFWithOptions(pdf, tr, entry.ContentMD, internalLinkMode, assets, snap.TitleLookup)
		}

		// Attached Map + internal-linked map pins (no external URLs)
		if entry.MapAsset != nil {
			pins := snap.PinsByMapEntry[entry.ID]
			if pdf.GetY() > 200 {
				pdf.AddPage()
			} else {
				pdf.Ln(4)
			}
			drawSectionHeading(pdf, tr, "Map: "+entry.Title)
			if rect, ok := embedAssetImageRectWithResolver(pdf, entry.MapAsset, assets, 170, 105); ok {
				if len(pins) > 0 {
					drawMapPinsOnPDFWithLinks(pdf, rect, internalLinkMode, pins)
				}
			} else {
				pdf.SetFont("Helvetica", "I", 9.5)
				pdf.SetTextColor(110, 108, 104)
				pdf.MultiCell(0, 5.5, tr("Map image format ("+entry.MapAsset.MimeType+") cannot be embedded in PDF."), "", "L", false)
				pdf.Ln(2)
			}

			if len(pins) > 0 {
				pdf.Ln(1.5)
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
						internalLinkMode.writeEntryLink(
							pdf,
							tr,
							5.5,
							pin.Label,
							strings.TrimSpace(*pin.TargetEntryID),
							"Helvetica",
							"B",
							9.5,
						)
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
	}

	// 4. Session Journals at the end of the document
	if len(snap.Journals) > 0 {
		pdf.AddPage()
		recordedJournalsSectionPage = pdf.PageNo()
		pdf.SetLink(journalsSectionLink, pdf.GetY(), pdf.PageNo())
		pdf.Bookmark(tr("Session Journals"), 0, -1)

		pdf.SetFont("Times", "B", 23)
		pdf.SetTextColor(24, 24, 27)
		pdf.MultiCell(0, 10, tr("Session Journals"), "", "L", false)
		y := pdf.GetY() + 2
		pdf.SetDrawColor(59, 91, 219)
		pdf.SetLineWidth(0.6)
		pdf.Line(20, y, 72, y)
		pdf.SetDrawColor(214, 211, 209)
		pdf.SetLineWidth(0.25)
		pdf.Line(72, y, 190, y)
		pdf.SetY(y + 8)

		for idx, j := range snap.Journals {
			if idx > 0 {
				if pdf.GetY() > 228 {
					pdf.AddPage()
				} else {
					pdf.Ln(8)
					sepY := pdf.GetY()
					pdf.SetDrawColor(230, 228, 224)
					pdf.SetLineWidth(0.25)
					pdf.Line(20, sepY, 190, sepY)
					pdf.SetY(sepY + 6)
				}
			}

			recordedJournalPages[j.ID] = pdf.PageNo()
			pdf.SetLink(journalLinks[j.ID], pdf.GetY(), pdf.PageNo())
			docTitle := fmt.Sprintf("Session #%d: %s", j.SessionNum, j.Title)
			pdf.Bookmark(tr(docTitle), 1, -1)

			pdf.SetFont("Times", "B", 16.5)
			pdf.SetTextColor(24, 24, 27)
			pdf.MultiCell(0, 7.8, tr(docTitle), "", "L", false)
			pdf.Ln(1)

			dateInfo := j.RealDate
			if strings.TrimSpace(j.InWorldDate) != "" {
				dateInfo = strings.TrimSpace(j.InWorldDate) + "   |   " + j.RealDate
			}
			if strings.TrimSpace(dateInfo) != "" {
				pdf.SetFont("Helvetica", "B", 8.5)
				pdf.SetTextColor(59, 91, 219)
				pdf.CellFormat(0, 5.5, tr(dateInfo), "", 1, "L", false, 0, "")
			}

			jy := pdf.GetY() + 1.5
			pdf.SetDrawColor(220, 218, 214)
			pdf.SetLineWidth(0.3)
			pdf.Line(20, jy, 190, jy)
			pdf.SetY(jy + 4.5)

			if strings.TrimSpace(j.ContentMD) != "" {
				s.renderMarkdownToPDFWithOptions(pdf, tr, j.ContentMD, internalLinkMode, assets, snap.TitleLookup)
			}
		}
	}

	return pdf, recordedEntryPages, recordedJournalPages, recordedJournalsSectionPage
}

func renderWorldCoverPage(
	pdf *fpdf.Fpdf,
	tr func(string) string,
	snap *worldPDFSnapshot,
	worldRootURL string,
) {
	pdf.AddPage()

	// Decorative accent rule near top
	pdf.SetDrawColor(59, 91, 219)
	pdf.SetLineWidth(1.2)
	pdf.Line(20, 54, 62, 54)

	pdf.SetY(62)
	pdf.SetFont("Times", "B", 30)
	pdf.SetTextColor(24, 24, 27)
	pdf.MultiCell(170, 13, tr(snap.World.Name), "", "L", false)
	pdf.Ln(4)

	if strings.TrimSpace(snap.World.Description) != "" {
		pdf.SetFont("Times", "", 13)
		pdf.SetTextColor(78, 74, 70)
		pdf.MultiCell(170, 7, tr(strings.TrimSpace(snap.World.Description)), "", "L", false)
		pdf.Ln(8)
	} else {
		pdf.Ln(4)
	}

	// Subtle horizontal rule
	ruleY := pdf.GetY()
	pdf.SetDrawColor(214, 211, 209)
	pdf.SetLineWidth(0.35)
	pdf.Line(20, ruleY, 190, ruleY)
	pdf.SetY(ruleY + 8)

	// Summary stats line
	stats := fmt.Sprintf(
		"%d Wiki Entries   |   %d Maps   |   %d Session Journals",
		len(snap.TreeNodes),
		snap.MapCount,
		len(snap.Journals),
	)
	pdf.SetFont("Helvetica", "B", 9.5)
	pdf.SetTextColor(90, 86, 82)
	pdf.CellFormat(0, 6, tr(stats), "", 1, "L", false, 0, "")

	pdf.SetFont("Helvetica", "", 9)
	pdf.SetTextColor(125, 122, 118)
	pdf.CellFormat(0, 6, tr("Generated "+time.Now().Format("2006-01-02")), "", 1, "L", false, 0, "")
	pdf.Ln(6)

	// Root URL of the world (the only reference to the source site in the document)
	pdf.SetFont("Helvetica", "B", 9)
	pdf.SetTextColor(70, 68, 64)
	pdf.Write(5.5, tr("World Root: "))
	pdf.SetFont("Helvetica", "U", 9)
	pdf.SetTextColor(47, 79, 208)
	pdf.WriteLinkString(5.5, tr(worldRootURL), worldRootURL)
	pdf.Ln(6)
}

func renderWorldTOC(
	pdf *fpdf.Fpdf,
	tr func(string) string,
	snap *worldPDFSnapshot,
	entryLinks map[string]int,
	journalsSectionLink int,
	journalLinks map[string]int,
	tocEntryPages map[string]int,
	tocJournalPages map[string]int,
	tocJournalsSectionPage int,
) {
	pdf.AddPage()
	pdf.Bookmark(tr("Table of Contents"), 0, -1)

	pdf.SetFont("Times", "B", 21)
	pdf.SetTextColor(24, 24, 27)
	pdf.CellFormat(0, 10, tr("Table of Contents"), "", 1, "L", false, 0, "")

	y := pdf.GetY() + 1.5
	pdf.SetDrawColor(59, 91, 219)
	pdf.SetLineWidth(0.55)
	pdf.Line(20, y, 64, y)
	pdf.SetDrawColor(214, 211, 209)
	pdf.SetLineWidth(0.25)
	pdf.Line(64, y, 190, y)
	pdf.SetY(y + 6)

	const (
		leftMargin = 20.0
		rightEdge  = 190.0
		pageColW   = 14.0
		indentStep = 5.5
		maxDepth   = 6
		rowH       = 6.0
	)

	renderTOCRow := func(depth int, label string, suffix string, bold bool, linkID int, pageNum int) {
		if pdf.GetY() > 272 {
			pdf.AddPage()
		}
		d := depth
		if d > maxDepth {
			d = maxDepth
		}
		indent := float64(d) * indentStep
		rowY := pdf.GetY()

		// Draw subtle tree connector guides for nested WikiTree items
		if d > 0 {
			pdf.SetDrawColor(205, 202, 196)
			pdf.SetLineWidth(0.25)
			branchX := leftMargin + float64(d-1)*indentStep + 2.0
			midY := rowY + rowH/2
			pdf.Line(branchX, rowY, branchX, midY)
			pdf.Line(branchX, midY, leftMargin+indent-1.0, midY)
		}

		titleX := leftMargin + indent
		titleMaxW := (rightEdge - pageColW - 2.0) - titleX
		if titleMaxW < 30 {
			titleMaxW = 30
		}

		style := ""
		fontSize := 9.5
		if bold {
			style = "B"
			fontSize = 10.0
		}
		pdf.SetFont("Helvetica", style, fontSize)

		fullLabel := label
		if suffix != "" {
			fullLabel = label + "  " + suffix
		}
		fitted := truncatePDFText(pdf, tr(fullLabel), titleMaxW)

		if bold {
			pdf.SetTextColor(28, 25, 23)
		} else {
			pdf.SetTextColor(47, 79, 208)
		}
		pdf.SetXY(titleX, rowY)
		pdf.CellFormat(titleMaxW, rowH, fitted, "", 0, "L", false, linkID, "")

		// Subtle dotted baseline connector between title and page number
		textW := pdf.GetStringWidth(fitted)
		dotStart := titleX + textW + 2.0
		dotEnd := rightEdge - pageColW - 1.5
		if dotEnd > dotStart+4.0 {
			pdf.SetDrawColor(218, 215, 210)
			pdf.SetLineWidth(0.15)
			baseY := rowY + rowH - 1.6
			for dx := dotStart; dx < dotEnd; dx += 1.8 {
				pdf.Line(dx, baseY, dx+0.4, baseY)
			}
		}

		pageStr := ""
		if pageNum > 0 {
			pageStr = fmt.Sprintf("%d", pageNum)
		}
		pdf.SetFont("Helvetica", style, 9.0)
		pdf.SetTextColor(110, 108, 104)
		pdf.SetXY(rightEdge-pageColW, rowY)
		pdf.CellFormat(pageColW, rowH, pageStr, "", 1, "R", false, linkID, "")
	}

	for idx, node := range snap.TreeNodes {
		if idx > 0 && node.Depth == 0 {
			if pdf.GetY() <= 268 {
				pdf.Ln(1.5)
			}
		}
		pageNum := 0
		if tocEntryPages != nil {
			pageNum = tocEntryPages[node.Entry.ID]
		}
		suffix := fmt.Sprintf("[%s]", node.Entry.Kind)
		renderTOCRow(
			node.Depth,
			node.Entry.Title,
			suffix,
			node.Depth == 0,
			entryLinks[node.Entry.ID],
			pageNum,
		)
	}

	if len(snap.Journals) > 0 {
		if pdf.GetY() > 260 {
			pdf.AddPage()
		} else if len(snap.TreeNodes) > 0 {
			pdf.Ln(4)
		}
		renderTOCRow(0, "Session Journals", fmt.Sprintf("(%d)", len(snap.Journals)), true, journalsSectionLink, tocJournalsSectionPage)
		for _, j := range snap.Journals {
			pageNum := 0
			if tocJournalPages != nil {
				pageNum = tocJournalPages[j.ID]
			}
			label := fmt.Sprintf("Session #%d: %s", j.SessionNum, j.Title)
			renderTOCRow(1, label, "", false, journalLinks[j.ID], pageNum)
		}
	}
}

func truncatePDFText(pdf *fpdf.Fpdf, encoded string, maxW float64) string {
	if pdf.GetStringWidth(encoded) <= maxW {
		return encoded
	}
	ellipsis := "..."
	ellipsisW := pdf.GetStringWidth(ellipsis)
	if maxW <= ellipsisW {
		return ellipsis
	}
	b := []byte(encoded)
	for len(b) > 0 && pdf.GetStringWidth(string(b))+ellipsisW > maxW {
		b = b[:len(b)-1]
	}
	return strings.TrimRight(string(b), " ") + ellipsis
}
