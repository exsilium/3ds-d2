/* <sys/sysinfo.h> for the 3DS (issue #206): the memory the layer's GlobalMemoryStatus reports,
 * from libctru's count of the application's region (compat.c). */
#ifndef REDIVIVUS_CTR_SYS_SYSINFO_H
#define REDIVIVUS_CTR_SYS_SYSINFO_H
#ifdef __cplusplus
extern "C" {
#endif
struct sysinfo {
    long uptime;
    unsigned long loads[3];
    unsigned long totalram, freeram, sharedram, bufferram, totalswap, freeswap;
    unsigned short procs;
    unsigned long totalhigh, freehigh;
    unsigned int mem_unit;
};
int sysinfo(struct sysinfo* info);
#ifdef __cplusplus
}
#endif
#endif
