/* <sys/vfs.h> for the 3DS (issue #206): statfs, by newlib's statvfs, which devkitARM's SD card
 * driver answers. The layer reads a volume's sizes from it (KernelFiles.cpp). */
#ifndef REDIVIVUS_CTR_SYS_VFS_H
#define REDIVIVUS_CTR_SYS_VFS_H
#include <sys/types.h>
#ifdef __cplusplus
extern "C" {
#endif
struct statfs {
    long f_type;
    long f_bsize;
    unsigned long long f_blocks, f_bfree, f_bavail, f_files, f_ffree;
    long f_namelen, f_frsize, f_flags;
    struct { int val[2]; } f_fsid;   /* (the layer makes a volume's serial number of it: nothing here) */
};
int statfs(const char* path, struct statfs* out);
#ifdef __cplusplus
}
#endif
#endif
