// Photocutera's Windows app: a MyGo window that shows ui/ in the system's WebView2, with file storage, downloads and AI tools in Go.
package main

import (
	"context"
	"embed"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"github.com/egoist/mygo"
)

//go:embed ui/*.js ui/*.html ui/*.css ui/engine ui/fonts ui/vendor
var files embed.FS

func main() {
	if len(os.Args) == 4 && os.Args[1] == "--ai" {
		aiMain(os.Args[2], os.Args[3])
		return
	}
	mygo.App.SetName("Photocutera")
	if !mygo.App.RequestSingleInstanceLock() {
		return
	}
	// Windows takes these types from the registry, where other programs change them.
	for ext, t := range map[string]string{".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".woff2": "font/woff2", ".wgsl": "text/plain"} {
		mime.AddExtensionType(ext, t)
	}
	ui, err := fs.Sub(files, "ui")
	if err != nil {
		fatal(err)
	}
	b, err := newBridge()
	if err != nil {
		fatal(err)
	}
	pages := http.FileServerFS(ui)
	mygo.Protocol.HandleFunc("mygo", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store") // or an update could run old scripts beside new ones
		if strings.HasPrefix(r.URL.Path, "/pc/") {
			b.ServeHTTP(w, r)
			return
		}
		pages.ServeHTTP(w, r)
	})
	mygo.App.WhenReady(func() {
		win := mygo.NewWindow(mygo.WindowOptions{Title: "Photocutera", URL: "/", Width: 1440, Height: 900, MinWidth: 1040, MinHeight: 640, Maximized: true, Hidden: true, BackgroundColor: "#18171a", TitleBarStyle: mygo.TitleBarHidden, TitleBarHeight: 51,
			Page: mygo.PageOptions{PinchZoom: true}}) // or a touchpad pinch never reaches the page, which zooms the canvas with it
		win.SetWindowButtonsTheme(mygo.ThemeDark)
		b.win = win
		p := win.Page()
		p.OnWillNavigate(func(e *mygo.NavigateEvent) {
			if !home(e.URL) {
				e.PreventDefault()
			}
		})
		p.SetWindowOpenHandler(func(mygo.WindowOpenRequest) *mygo.WindowOptions { return nil })
		p.SetPermissionHandler(func(mygo.PermissionRequest) bool { return false })
		p.OnRenderProcessGone(func(reason string) {
			b.log("web view stopped: " + reason)
			switch reason {
			case "crashed":
				p.Reload() // back to the project list, instead of an empty window
			case "browser-exited":
				go func() {
					mygo.Dialog.Error("Photocutera has to restart", "Windows' web view stopped. Open Photocutera again to go on. Changes from the last second may be missing.")
					win.Destroy()
				}()
			}
		})
		saveOnClose(win)
		win.OnReadyToShow(win.Show)
		mygo.App.OnSecondInstance(func([]string, string) { win.Restore(); win.Focus() })
	})
	err = mygo.App.Run()
	b.close()
	if err != nil {
		fatal(err)
	}
}

// saveOnClose keeps the window open until the page has saved, because edits are saved only a moment after they are made.
func saveOnClose(win *mygo.Window) {
	closing := false // only touched on the main thread
	win.OnClose(func(e *mygo.CloseEvent) {
		e.PreventDefault()
		if closing {
			return
		}
		closing = true
		go func() {
			ctx, stop := context.WithTimeout(context.Background(), 10*time.Second)
			defer stop()
			if _, err := win.Page().EvalContext(ctx, "await window.__pc?.save()"); err != nil {
				a, e := mygo.Dialog.Message(mygo.MessageOptions{Parent: win, Type: mygo.MessageWarning, Title: "Photocutera", Message: "Your last changes are not saved", Detail: strings.TrimPrefix(err.Error(), "mygo: javascript error: "), Buttons: []string{"Keep open", "Close without saving"}})
				if e == nil && a.Button != 1 {
					mygo.RunOnMain(func() { closing = false })
					return
				}
			}
			win.Destroy()
		}()
	})
}

// fatal shows the reason in a message box, because a window program has no console to print it to.
func fatal(err error) {
	text, _ := syscall.UTF16PtrFromString(err.Error())
	title, _ := syscall.UTF16PtrFromString("Photocutera has to close")
	syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(text)), uintptr(unsafe.Pointer(title)), 0x10)
	os.Exit(1)
}

func home(url string) bool {
	return strings.HasPrefix(url, "mygo://localhost/") || strings.HasPrefix(url, "http://mygo.localhost/")
}
