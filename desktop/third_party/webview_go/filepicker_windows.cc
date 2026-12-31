#define NOMINMAX
#include <windows.h>
#include <commdlg.h>
#include <memory>
#include <string>
#include <vector>
#include "WebView2.h"
#define WEBVIEW_HEADER
#include "webview.h"

namespace {

struct release_com {
  void operator()(IUnknown *object) const { object->Release(); }
};

template <typename T> using com_ptr = std::unique_ptr<T, release_com>;

template <typename T, typename U> com_ptr<T> query(U *object, const IID &iid) {
  T *result = nullptr;
  object->QueryInterface(iid, reinterpret_cast<void **>(&result));
  return com_ptr<T>(result);
}

// These optional COM interfaces are newer than the vendored SDK. The IIDs and
// slots below are from the Microsoft.Web.WebView2 1.0.3405.78 C declarations.
const IID environment14 = {0xa5e9fad9, 0xc875, 0x59da,
                           {0x9b, 0xd7, 0x47, 0x3a, 0xa5, 0xca, 0x1c, 0xef}};
const IID webview23 = {0x508f0db5, 0x90c4, 0x5872,
                      {0x90, 0xa7, 0x26, 0x7a, 0x91, 0x37, 0x75, 0x02}};
const IID collection_view = {0x0f36fd87, 0x4f69, 0x4415,
                             {0x98, 0xda, 0x88, 0x8f, 0x89, 0xfb, 0x9a, 0x33}};
enum web_file_permission { read_only = 0, read_write = 1 };
enum webview_slot {
  create_file_handle = 26, create_object_collection = 28, post_with_objects = 125
};

template <typename... Args>
HRESULT call_slot(IUnknown *object, webview_slot slot, Args... args) {
  auto **table = *reinterpret_cast<void ***>(object);
  using method = HRESULT(STDMETHODCALLTYPE *)(IUnknown *, Args...);
  return reinterpret_cast<method>(table[slot])(object, args...);
}

bool has_source(ICoreWebView2 *web, const wchar_t *url) {
  wchar_t *source = nullptr;
  const bool matches = SUCCEEDED(web->get_Source(&source)) && source &&
                       std::wstring(source) == url;
  CoTaskMemFree(source);
  return matches;
}

} // namespace

extern "C" int whitesoft_pick_native_file(webview_t w, int mode,
                                         const wchar_t *suggested,
                                         const wchar_t *url,
                                         const wchar_t *message) {
  auto *controller = static_cast<ICoreWebView2Controller *>(
      webview_get_native_handle(w, WEBVIEW_NATIVE_HANDLE_KIND_BROWSER_CONTROLLER));
  if (!controller) return -1;
  ICoreWebView2 *raw_web = nullptr;
  if (FAILED(controller->get_CoreWebView2(&raw_web)) || !raw_web) return -1;
  com_ptr<ICoreWebView2> web(raw_web);
  if (!has_source(web.get(), url)) return -2;
  auto posting = query<IUnknown>(web.get(), webview23);
  auto web2 = query<ICoreWebView2_2>(web.get(), IID_ICoreWebView2_2);
  if (!posting || !web2) return -1;
  ICoreWebView2Environment *raw_env = nullptr;
  if (FAILED(web2->get_Environment(&raw_env)) || !raw_env) return -1;
  com_ptr<ICoreWebView2Environment> base_env(raw_env);
  auto env = query<IUnknown>(base_env.get(), environment14);
  if (!env) return -1;

  const bool save = mode == 0;
  std::vector<wchar_t> path(32768);
  if (save) {
    std::wstring filename(suggested);
    for (auto &c : filename) {
      if (c < 32 || wcschr(L"\\/:*?\"<>|", c)) c = L'_';
    }
    if (filename.size() < 256) filename.copy(path.data(), filename.size());
  }
  OPENFILENAMEW dialog{};
  dialog.lStructSize = sizeof(dialog);
  dialog.hwndOwner = static_cast<HWND>(webview_get_window(w));
  dialog.lpstrFile = path.data();
  dialog.nMaxFile = static_cast<DWORD>(path.size());
  dialog.lpstrTitle = save ? L"\x53e6\x5b58\x4e3a" : L"\x6253\x5f00";
  dialog.lpstrFilter = save ? L"WhiteSoft (*.note)\0*.note\0" :
                      mode == 2 ? L"PDF (*.pdf)\0*.pdf\0" :
                      L"WhiteSoft / PDF\0*.note;*.whiteboard;*.pdf\0";
  dialog.lpstrDefExt = save ? L"note" : nullptr;
  dialog.Flags = OFN_EXPLORER | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR |
                 (save ? OFN_OVERWRITEPROMPT : OFN_FILEMUSTEXIST);
  const BOOL selected = save ? GetSaveFileNameW(&dialog) : GetOpenFileNameW(&dialog);
  if (!selected) return CommDlgExtendedError() == 0 ? 0 : -2;
  if (!has_source(web.get(), url)) return -2;

  const wchar_t *extension = wcsrchr(path.data() + dialog.nFileOffset, L'.');
  const bool note = extension && _wcsicmp(extension, L".note") == 0;
  const bool whiteboard = extension && _wcsicmp(extension, L".whiteboard") == 0;
  const bool pdf = extension && _wcsicmp(extension, L".pdf") == 0;
  if (save ? !note : mode == 2 ? !pdf : !(note || whiteboard || pdf)) return -2;
  const auto permission = !save && pdf ? read_only : read_write;
  IUnknown *raw_file = nullptr;
  if (FAILED(call_slot(env.get(), create_file_handle,
                       static_cast<LPCWSTR>(path.data()), permission, &raw_file)) ||
      !raw_file) return -2;
  com_ptr<IUnknown> file(raw_file);
  IUnknown *raw_collection = nullptr;
  IUnknown *items[] = {file.get()};
  if (FAILED(call_slot(env.get(), create_object_collection, UINT32{1},
                       static_cast<IUnknown **>(items), &raw_collection)) ||
      !raw_collection) return -2;
  com_ptr<IUnknown> collection(raw_collection);
  auto view = query<IUnknown>(collection.get(), collection_view);
  if (!view) return -2;
  return SUCCEEDED(call_slot(posting.get(), post_with_objects, message, view.get())) ? 1 : -2;
}
