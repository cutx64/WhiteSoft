//go:build windows

package desktop

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	webview "github.com/webview/webview_go"
	"golang.org/x/sys/windows/registry"
)

// webView2Client is the Edge WebView2 runtime's installer key.  Both the
// machine-wide and the 32-bit view of it are checked, because the runtime is
// registered per architecture and per install scope.
const webView2Client = `SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}`

// ErrNoRuntime is returned when the WebView2 runtime is not installed.
var ErrNoRuntime = fmt.Errorf("系统缺少 Microsoft Edge WebView2 运行时" +
	"，Windows 10 和 11 一般自带，也可以安装微软官方的 WebView2 Runtime 后重试")

// Open shows the client in a native window and blocks until the user closes it.
//
// It locks the OS thread for its whole life: WebView2 requires its window and
// message loop to live on the process main thread.
func Open(opts Options) Result {
	opts = opts.withDefaults()
	if !WebView2Available() {
		return Result{Err: ErrNoRuntime}
	}
	// The engine keeps a profile: cache, cookies, GPU shaders. Left alone it
	// puts that folder next to the executable, so a freshly copied binary writes
	// a directory beside itself on first run, which is the shape security
	// software watches for. It belongs in the user's local application data.
	dir, err := prepareUserDataFolder(userDataFolderName)
	if err != nil {
		return Result{Err: err}
	}
	if opts.Debug {
		fmt.Fprintln(os.Stderr, "WebView2 数据目录："+dir)
	}
	tuneEngine()

	runtime.LockOSThread()
	defer runtime.UnlockOSThread()

	w := webview.New(opts.Debug)
	// A failed engine creation yields a null handle, not an error, and the
	// window is created even when the engine behind it is not. Both look the
	// same from here: the profile could not be used.
	//
	// A profile written by a run started at another privilege level cannot be
	// reused, and neither can one another instance still holds; both are common
	// on a machine where some shortcuts run elevated. The second attempt
	// therefore takes a fresh folder, which turns a
	// launch that could only show an error into a working window.
	if w.Window() == nil || !w.EngineReady() {
		w.Destroy()
		fresh := fmt.Sprintf("WebView2-%d", os.Getpid())
		dir, err = prepareUserDataFolder(fresh)
		if err != nil {
			return Result{Err: err}
		}
		if opts.Debug {
			fmt.Fprintln(os.Stderr, "WebView2 重试目录："+dir)
		}
		w = webview.New(opts.Debug)
		if w.Window() == nil || !w.EngineReady() {
			w.Destroy()
			return Result{Err: errEngine(dir)}
		}
	}
	defer w.Destroy()

	applyWindowIcon(w.Window())
	w.SetTitle(opts.Title)
	w.SetSize(opts.Width, opts.Height, webview.HintNone)
	// The page needs to know it is running inside the shell, and the shell needs
	// its close hook in place before the page boots and closes the window itself.
	w.Init("window.whitesoftDesktop = true;")
	installCloseGuard(w, uintptr(w.Window()))
	pickingFile := false
	if err := w.Bind("whitesoftPickFile", func(id, mode, suggested string) bool {
		if pickingFile {
			return false
		}
		pickingFile = true
		// The dialog runs its own message loop. Start it after the WebView2
		// WebMessageReceived callback returns, on the same UI thread.
		w.Dispatch(func() {
			defer func() { pickingFile = false }()
			message, _ := json.Marshal(map[string]string{"whiteSoftFilePicker": id})
			status, err := webview.PickNativeFile(w, opts.URL, string(message), mode, suggested)
			result := map[string]string{"id": id, "status": status}
			if err != nil {
				result["error"] = err.Error()
			}
			payload, _ := json.Marshal(result)
			w.Eval(`window.dispatchEvent(new CustomEvent('whitesoft-file-picker-result', { detail: ` + string(payload) + ` }));`)
		})
		return true
	}); err != nil {
		return Result{Err: err}
	}
	w.Navigate(opts.URL)
	w.Run()
	return Result{}
}

// WebView2Available reports whether the runtime is installed.
func WebView2Available() bool {
	return webView2Version() != ""
}

// UserDataFolder is where the WebView2 profile is kept.
func UserDataFolder() string {
	dir, err := userDataFolder()
	if err != nil {
		return ""
	}
	return dir
}

// userDataFolderName is the profile folder used first. A retry after a failed
// start appends a suffix so it cannot collide with whatever held the first one.
const userDataFolderName = "WebView2"

func userDataFolder() (string, error) {
	return userDataFolderFor(userDataFolderName)
}

func userDataFolderFor(name string) (string, error) {
	base, err := os.UserCacheDir()
	if err != nil {
		return "", fmt.Errorf("拿不到本地应用数据目录：%w", err)
	}
	return filepath.Join(base, "WhiteSoft", name), nil
}

// profileRoots lists the places the profile may live, most preferred first.
//
// One location is not enough: a process started from Explorer gets a different
// token context than the same program started from a terminal, and on at least
// one machine that context was refused write access to
// %LOCALAPPDATA%\WhiteSoft while the temp folder under the same profile stayed
// writable. Trying each in turn turns that into a working window.
func profileRoots() []string {
	seen := map[string]bool{}
	var roots []string
	add := func(dir string) {
		if dir == "" || seen[dir] {
			return
		}
		seen[dir] = true
		roots = append(roots, dir)
	}
	if dir, err := os.UserCacheDir(); err == nil {
		add(filepath.Join(dir, "WhiteSoft"))
	}
	if dir := os.Getenv("TEMP"); dir != "" {
		add(filepath.Join(dir, "WhiteSoft"))
	}
	if dir := os.Getenv("APPDATA"); dir != "" {
		add(filepath.Join(dir, "WhiteSoft"))
	}
	// Beside the program. A confined context can write where the program itself
	// lives even when the whole user profile is read-only, so this is the
	// fallback that keeps the window working there.
	if exe, err := os.Executable(); err == nil {
		add(filepath.Join(filepath.Dir(exe), "WhiteSoftData"))
	}
	return roots
}

// prepareUserDataFolder creates the profile directory and points the engine at
// it before the environment is created. Every candidate is tried, and the first
// one that can actually be written becomes the profile.
func prepareUserDataFolder(name string) (string, error) {
	roots := profileRoots()
	requested := strings.TrimSpace(os.Getenv("WHITESOFT_DATA_DIR"))
	dirs := make([]string, 0, len(roots)+2)
	if requested != "" {
		dirs = append(dirs, filepath.Join(requested, name))
	}
	for _, root := range roots {
		if requested != "" {
			// A fallback for an explicit request gets its own profile instead
			// of opening a different, potentially active default profile.
			dirs = append(dirs, filepath.Join(root, fmt.Sprintf("%s-fallback-%d", name, os.Getpid())))
		} else {
			dirs = append(dirs, filepath.Join(root, name))
		}
	}
	// Older builds gave the built-in loader its own roaming path. Keep an
	// existing default profile so bookmarks to local boards and preferences
	// survive the fix, while explicit and retry directories are isolated.
	if name == userDataFolderName && requested == "" {
		roaming := os.Getenv("APPDATA")
		if exe, err := os.Executable(); err == nil && roaming != "" && len(dirs) > 0 {
			legacy := filepath.Join(roaming, filepath.Base(exe))
			_, legacyErr := os.Stat(filepath.Join(legacy, "EBWebView"))
			_, defaultErr := os.Stat(filepath.Join(dirs[0], "EBWebView"))
			if legacyErr == nil && os.IsNotExist(defaultErr) {
				dirs = append([]string{legacy}, dirs...)
			}
		}
	}
	var tried []string
	for i, candidate := range dirs {
		dir, err := filepath.Abs(candidate)
		if err != nil {
			tried = append(tried, fmt.Sprintf("%s —— %v", candidate, err))
			continue
		}
		if err := os.MkdirAll(dir, 0o755); err != nil {
			tried = append(tried, fmt.Sprintf("%s —— %v", dir, err))
			continue
		}
		// A directory can exist and still refuse a write, which is the shape
		// this failure takes on the affected machine.
		if err := probeProfileWrite(dir); err != nil {
			tried = append(tried, fmt.Sprintf("%s —— %v", dir, err))
			continue
		}
		if err := os.Setenv("WEBVIEW2_USER_DATA_FOLDER", dir); err != nil {
			return "", err
		}
		if requested != "" && i > 0 {
			fmt.Fprintf(os.Stderr, "指定的 WebView2 数据目录不可写，已使用 %s。原因：%s\n", dir, tried[0])
		}
		return dir, nil
	}
	return "", fmt.Errorf("没有任何位置可以用来放 WebView2 数据目录，试过：\n%s\n\n"+
		"可以用 --data-dir 指定一个可写的目录，或者设环境变量 WHITESOFT_DATA_DIR。",
		strings.Join(tried, "\n"))
}

func probeProfileWrite(dir string) error {
	file, err := os.CreateTemp(dir, ".write-test-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	_, writeErr := file.WriteString("ok")
	closeErr := file.Close()
	if writeErr != nil {
		return writeErr
	}
	return closeErr
}

func webView2Version() string {
	for _, access := range []uint32{registry.WOW64_64KEY, registry.WOW64_32KEY} {
		k, err := registry.OpenKey(registry.LOCAL_MACHINE, webView2Client, registry.QUERY_VALUE|access)
		if err != nil {
			continue
		}
		v, _, err := k.GetStringValue("pv")
		k.Close()
		if err == nil && strings.TrimSpace(v) != "" && strings.TrimSpace(v) != "0.0.0.0" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}

// WebView2Version exposes the installed runtime version for the startup banner.
func WebView2Version() string { return webView2Version() }

// errEngine explains a window that could not get an engine behind it.
//
// The profile directory is the usual reason: a run that did not exit cleanly
// still holds it, or it was written by a run started with other privileges, so
// the engine cannot start and the window stays empty.
func errEngine(dir string) error {
	return fmt.Errorf("WebView2 引擎初始化失败或超时。\n\n已试用独立数据目录：%s", dir)
}

// tuneEngine trims what the engine keeps and does in the background. The app is
// a single local page, so the defaults meant for browsing the web are wasted:
// a disk cache measured in hundreds of megabytes, background network calls and
// component updates, and a renderer process per site.
//
// Only applied when the user has not set the variable, so an explicit choice
// always wins.
func tuneEngine() {
	if os.Getenv("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS") != "" {
		return
	}
	os.Setenv("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", strings.Join([]string{
		"--disk-cache-size=33554432",      // 32 MB of HTTP cache instead of the default
		"--disable-background-networking", // no phone-home while idle
		"--disable-component-update",      // the engine is updated by Windows, not per app
		"--disable-sync",
		"--process-per-site", // one renderer for the one page we show
	}, " "))
}
