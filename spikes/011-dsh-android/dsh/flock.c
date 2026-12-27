#include <node_api.h>
#include <sys/file.h>
#include <errno.h>
static napi_value TryLock(napi_env env, napi_callback_info info) {
  size_t n = 2; napi_value a[2], g, v; int32_t fd = -1;
  napi_get_cb_info(env, info, &n, a, NULL, NULL);
  napi_get_value_int32(env, a[0], &fd);
  int e = flock(fd, LOCK_EX | LOCK_NB) == 0 ? 0 : errno;
  napi_create_int32(env, e, &v); napi_get_global(env, &g);
  napi_call_function(env, g, a[1], 1, &v, NULL);
  return NULL;
}
NAPI_MODULE_INIT() { napi_value f; napi_create_function(env, "tryLock", NAPI_AUTO_LENGTH, TryLock, NULL, &f); napi_set_named_property(env, exports, "tryLock", f); return exports; }
