package webview

/*
#cgo LDFLAGS: -lcomdlg32
#include "webview.h"
#include <stddef.h>
int whitesoft_pick_native_file(webview_t w, int mode, const wchar_t *suggested,
                               const wchar_t *url, const wchar_t *message);
*/
import "C"

import (
	"errors"
	"syscall"
	"unsafe"
)

// PickNativeFile shows a Windows file dialog. On selection, WebView2 posts the
// file handle to the named page with the supplied JSON message. The path stays native.
func PickNativeFile(view WebView, url, message, mode, suggested string) (string, error) {
	w := view.(*webview)
	var pickerMode C.int
	switch mode {
	case "save":
	case "open":
		pickerMode = 1
	case "pdf":
		pickerMode = 2
	default:
		return "", errors.New("未知的文件对话框类型")
	}
	url16, err := syscall.UTF16PtrFromString(url)
	if err != nil {
		return "", err
	}
	message16, err := syscall.UTF16PtrFromString(message)
	if err != nil {
		return "", err
	}
	suggested16, err := syscall.UTF16PtrFromString(suggested)
	if err != nil {
		return "", err
	}
	switch C.whitesoft_pick_native_file(w.w, pickerMode, (*C.wchar_t)(unsafe.Pointer(suggested16)),
		(*C.wchar_t)(unsafe.Pointer(url16)), (*C.wchar_t)(unsafe.Pointer(message16))) {
	case -1:
		return "unsupported", nil
	case 0:
		return "cancelled", nil
	case 1:
		return "posted", nil
	default:
		return "", errors.New("Windows 文件对话框或 WebView2 文件访问失败")
	}
}
