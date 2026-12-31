// Package sheettest draws blank sheet music for tests.
package sheettest

import (
	"bytes"
	"fmt"
	"strings"
)

// Number is a fret number on the TAB.
type Number struct {
	Line, String int // counted from 1
	X            float64
	Text         string
}

// PDF draws one page. Each number is a line of music, a staff over its TAB, with that many bars.
func PDF(barsPerLine ...int) []byte { return PDFWithNumbers(nil, barsPerLine...) }

// PDFWithNumbers is PDF with fret numbers on the TAB. The page is 612 wide, with music from 50 to 560.
func PDFWithNumbers(numbers []Number, barsPerLine ...int) []byte {
	const left, right = 50, 560
	var ink strings.Builder
	stroke := func(x0, y0, x1, y1 float64) { fmt.Fprintf(&ink, "%.1f %.1f m %.1f %.1f l S\n", x0, y0, x1, y1) }
	ink.WriteString("0.8 w\n")
	for i, bars := range barsPerLine {
		top := 740 - float64(i)*150
		const staffGap, tabGap, tabTop = 5.0, 7.0, 50.0
		for n := range 5 {
			stroke(left, top-float64(n)*staffGap, right, top-float64(n)*staffGap)
		}
		for n := range 6 {
			stroke(left, top-tabTop-float64(n)*tabGap, right, top-tabTop-float64(n)*tabGap)
		}
		for n := range bars + 1 {
			x := left + float64(n)*(right-left)/float64(bars)
			stroke(x, top, x, top-4*staffGap)
			stroke(x, top-tabTop, x, top-tabTop-5*tabGap)
		}
	}
	for _, n := range numbers {
		wide := 4.5 * float64(len(n.Text))
		y := 740 - float64(n.Line-1)*150 - 50 - float64(n.String-1)*7
		fmt.Fprintf(&ink, "1 g %.1f %.1f %.1f 7 re f 0 g BT /F 8 Tf %.1f %.1f Td (%s) Tj ET\n", n.X-wide/2-0.5, y-3.5, wide+1, n.X-wide/2, y-2.9, n.Text)
	}
	objects := []string{
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [ 3 0 R ] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> /Contents 4 0 R >>",
		fmt.Sprintf("<< /Length %d >>\nstream\n%sendstream", ink.Len(), ink.String()),
	}
	var pdf bytes.Buffer
	pdf.WriteString("%PDF-1.4\n")
	offsets := make([]int, len(objects))
	for i, body := range objects {
		offsets[i] = pdf.Len()
		fmt.Fprintf(&pdf, "%d 0 obj\n%s\nendobj\n", i+1, body)
	}
	xref := pdf.Len()
	fmt.Fprintf(&pdf, "xref\n0 %d\n0000000000 65535 f \n", len(objects)+1)
	for _, at := range offsets {
		fmt.Fprintf(&pdf, "%010d 00000 n \n", at)
	}
	fmt.Fprintf(&pdf, "trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", len(objects)+1, xref)
	return pdf.Bytes()
}
