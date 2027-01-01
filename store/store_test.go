package store

import (
	"archive/tar"
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func tid(c string) string { return strings.Repeat(c, 64) }

func put(t *testing.T, root, rel, data string) string {
	t.Helper()
	f := filepath.Join(root, rel)
	if err := os.MkdirAll(filepath.Dir(f), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(f, []byte(data), 0o644); err != nil {
		t.Fatal(err)
	}
	return f
}

func TestLog(t *testing.T) {
	s := Store{Dir: t.TempDir()}
	now := time.Date(2027, 1, 2, 3, 4, 5, 0, time.UTC)
	if s.ReadLog() != "" {
		t.Fatal("a new log is not empty")
	}
	for _, text := range []string{"first\n", strings.Repeat("x", maxLog), "second", "third"} {
		if err := s.Log(text, now); err != nil {
			t.Fatal(err)
		}
	}
	got := s.ReadLog()
	if !strings.HasPrefix(got, "2027-01-02 03:04:05 first\n\n") || !strings.HasSuffix(got, " second\n\n2027-01-02 03:04:05 third\n\n") {
		t.Fatal("entries are missing or out of order")
	}
	if b, err := os.ReadFile(filepath.Join(s.Dir, "logs", "errors.log")); err != nil || len(b) > 100 {
		t.Fatal("a full log was not put aside", len(b), err)
	}
}

func putMedia(t *testing.T, root, name string) {
	t.Helper()
	f := put(t, root, filepath.Join("media", name), "{}")
	past := time.Now().Add(-time.Hour)
	if err := os.Chtimes(f, past, past); err != nil {
		t.Fatal(err)
	}
}

func putProject(t *testing.T, root, name string, v any) {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	put(t, root, filepath.Join("projects", name), string(b))
}

func has(root, rel string) bool { return exists(filepath.Join(root, rel)) }

func TestCleanMediaUnusedOldDeleted(t *testing.T) {
	root := t.TempDir()
	putMedia(t, root, tid("a")+".png")
	got := Store{Dir: root}.CleanMedia(nil, time.Now())
	if !slices.Equal(got, []string{tid("a")}) {
		t.Fatalf("got %v", got)
	}
	if has(root, "media/"+tid("a")+".png") {
		t.Fatal("file not deleted")
	}
}

func TestCleanMediaUsedSurvives(t *testing.T) {
	root := t.TempDir()
	for _, c := range "abcdef9" {
		putMedia(t, root, tid(string(c))+".jpg")
	}
	putProject(t, root, "p.json", map[string]any{
		"layers": []any{map[string]any{"src": tid("a"), "matte": tid("b"), "focus": tid("9")}},
		"files":  []any{map[string]any{"id": tid("c")}},
	})
	put(t, root, "stickers.json", `[{"id":"`+tid("d")+`","ext":"png"}]`)
	got := Store{Dir: root}.CleanMedia([]string{tid("e")}, time.Now())
	if !slices.Equal(got, []string{tid("f")}) {
		t.Fatalf("got %v", got)
	}
	for _, c := range "abcde9" {
		if !has(root, "media/"+tid(string(c))+".jpg") {
			t.Errorf("%c deleted", c)
		}
	}
	if has(root, "media/"+tid("f")+".jpg") {
		t.Error("f not deleted")
	}
}

func TestCleanMediaBrokenJSONDeletesNothing(t *testing.T) {
	root := t.TempDir()
	s := Store{Dir: root}
	putMedia(t, root, tid("a")+".png")
	for _, bad := range []string{`{"layers": [`, `{"files": []}`, `{"layers": [], "files": {}}`, `null`} {
		put(t, root, "projects/bad.json", bad)
		if got := s.CleanMedia(nil, time.Now()); len(got) != 0 {
			t.Fatalf("%s: got %v", bad, got)
		}
		if !has(root, "media/"+tid("a")+".png") {
			t.Fatalf("%s: file deleted", bad)
		}
	}
	os.RemoveAll(filepath.Join(root, "projects"))
	put(t, root, "stickers.json", "{}")
	if got := s.CleanMedia(nil, time.Now()); len(got) != 0 {
		t.Fatalf("bad stickers: got %v", got)
	}
	if !has(root, "media/"+tid("a")+".png") {
		t.Fatal("bad stickers: file deleted")
	}
}

func TestCleanMediaFreshSurvives(t *testing.T) {
	root := t.TempDir()
	put(t, root, "media/"+tid("a")+".png", "{}")
	if got := (Store{Dir: root}).CleanMedia(nil, time.Now()); len(got) != 0 {
		t.Fatalf("got %v", got)
	}
	if !has(root, "media/"+tid("a")+".png") {
		t.Fatal("fresh file deleted")
	}
}

func TestCleanMediaForeignNamesSurvive(t *testing.T) {
	root := t.TempDir()
	names := []string{"notes.txt", strings.ToUpper(tid("a")) + ".png", tid("b") + ".png.tmp", tid("c") + ".toolong"}
	for _, n := range names {
		putMedia(t, root, n)
	}
	if got := (Store{Dir: root}).CleanMedia(nil, time.Now()); len(got) != 0 {
		t.Fatalf("got %v", got)
	}
	for _, n := range names {
		if !has(root, "media/"+n) {
			t.Errorf("%s deleted", n)
		}
	}
}

func TestCleanMediaMissingFolders(t *testing.T) {
	root := t.TempDir()
	if got := (Store{Dir: root}).CleanMedia(nil, time.Now()); got == nil || len(got) != 0 {
		t.Fatalf("got %v", got)
	}
	if got := (Store{Dir: filepath.Join(root, "nope")}).CleanMedia(nil, time.Now()); got == nil || len(got) != 0 {
		t.Fatalf("got %v", got)
	}
}

func TestBadIDsTouchNothing(t *testing.T) {
	for _, id := range []string{"", "A", "a/b", "..", "a b", "a.b", "con", "nul", "com1", "lpt9", strings.Repeat("a", 65)} {
		root := t.TempDir()
		s := Store{Dir: root}
		if err := s.SaveAsset(id, "png", strings.NewReader("x")); err == nil {
			t.Errorf("SaveAsset(%q) no error", id)
		}
		if _, err := s.AssetPath(id, "png"); err == nil {
			t.Errorf("AssetPath(%q) no error", id)
		}
		if err := s.SaveProject(id, "{}", "data:image/png;base64,AA=="); err == nil {
			t.Errorf("SaveProject(%q) no error", id)
		}
		if _, err := s.LoadProject(id); err == nil {
			t.Errorf("LoadProject(%q) no error", id)
		}
		if err := s.DeleteProject(id); err == nil {
			t.Errorf("DeleteProject(%q) no error", id)
		}
		p := Packs{Dir: root, List: map[string][]File{}}
		if err := p.Get(context.Background(), id, func(float64) {}); err == nil {
			t.Errorf("Get(%q) no error", id)
		}
		if entries, _ := os.ReadDir(root); len(entries) != 0 {
			t.Errorf("id %q touched disk: %v", id, entries)
		}
	}
	if err := (Store{Dir: t.TempDir()}).SaveAsset("abc", "toolong", strings.NewReader("x")); err == nil {
		t.Error("bad extension accepted")
	}
}

func TestChecksumMismatchRemovesPart(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("hello"))
	}))
	defer srv.Close()
	root := t.TempDir()
	p := Packs{
		Dir:    root,
		List:   map[string][]File{"vision": {{Name: "m.onnx", URL: srv.URL, Size: 5, SHA256: strings.Repeat("0", 64)}}},
		Client: srv.Client(),
	}
	if err := p.Get(context.Background(), "vision", func(float64) {}); err == nil {
		t.Fatal("want checksum error")
	}
	for _, n := range []string{"m.onnx", "m.onnx.part"} {
		if has(root, n) {
			t.Errorf("%s left behind", n)
		}
	}
}

func TestUntarRejectsEscape(t *testing.T) {
	var buf bytes.Buffer
	tw := tar.NewWriter(&buf)
	if err := tw.WriteHeader(&tar.Header{Name: "../evil.txt", Mode: 0o644, Size: 2, Typeflag: tar.TypeReg}); err != nil {
		t.Fatal(err)
	}
	tw.Write([]byte("hi"))
	tw.Close()
	base := t.TempDir()
	dst := filepath.Join(base, "out")
	if err := os.Mkdir(dst, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := untar(&buf, dst); err == nil {
		t.Fatal("want error for ../ entry")
	}
	if has(base, "evil.txt") || has(dst, "../evil.txt") {
		t.Fatal("wrote outside dst")
	}
}

func TestCleanMediaSweepsOldTempFiles(t *testing.T) {
	root := t.TempDir()
	for _, f := range []string{"stickers.json.1.tmp", "media/a.png.1.tmp", "projects/b.json.1.tmp"} {
		put(t, root, f, "x")
	}
	s := Store{Dir: root}
	s.CleanMedia(nil, time.Now())
	if !has(root, "media/a.png.1.tmp") {
		t.Fatal("deleted a temp file that may still be written")
	}
	s.CleanMedia(nil, time.Now().Add(25*time.Hour))
	if has(root, "stickers.json.1.tmp") || has(root, "media/a.png.1.tmp") || has(root, "projects/b.json.1.tmp") {
		t.Fatal("old temp files survived")
	}
}
