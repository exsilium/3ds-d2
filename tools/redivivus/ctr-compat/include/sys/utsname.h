/* <sys/utsname.h> for the 3DS (issue #206): the system's name for the layer's crash report. */
#ifndef REDIVIVUS_CTR_SYS_UTSNAME_H
#define REDIVIVUS_CTR_SYS_UTSNAME_H
#ifdef __cplusplus
extern "C" {
#endif
struct utsname { char sysname[32], nodename[32], release[32], version[32], machine[32]; };
int uname(struct utsname* out);
#ifdef __cplusplus
}
#endif
#endif
