/* <execinfo.h> for the 3DS (issue #206): no backtrace is to be had from newlib. The layer's
 * crash report writes no frames; Luma3DS's own exception screen and dump say where. */
#ifndef REDIVIVUS_CTR_EXECINFO_H
#define REDIVIVUS_CTR_EXECINFO_H
#ifdef __cplusplus
extern "C" {
#endif
int backtrace(void** buffer, int size);
char** backtrace_symbols(void* const* buffer, int size);
void backtrace_symbols_fd(void* const* buffer, int size, int fd);
#ifdef __cplusplus
}
#endif
#endif
