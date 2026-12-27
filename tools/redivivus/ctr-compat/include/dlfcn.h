/* <dlfcn.h> for the 3DS (issue #206): there are no libraries to open at run time. The layer's
 * LoadLibrary and GetProcAddress find nothing, as for a library that is not installed. */
#ifndef REDIVIVUS_CTR_DLFCN_H
#define REDIVIVUS_CTR_DLFCN_H
#ifdef __cplusplus
extern "C" {
#endif
#define RTLD_LAZY 1
#define RTLD_NOW 2
#define RTLD_LOCAL 0
#define RTLD_GLOBAL 0x100
typedef struct { const char* dli_fname; void* dli_fbase; const char* dli_sname; void* dli_saddr; } Dl_info;
void* dlopen(const char* path, int mode);
int dlclose(void* handle);
void* dlsym(void* handle, const char* name);
char* dlerror(void);
int dladdr(const void* addr, Dl_info* info);
#ifdef __cplusplus
}
#endif
#endif
