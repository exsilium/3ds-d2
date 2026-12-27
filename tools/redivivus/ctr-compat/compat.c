/* What the headers beside this declare, for the 3DS (issue #206): the little of a POSIX system
 * that Redivivus' layer under the game asks for and newlib with libctru has not. */
#include <errno.h>
#include <malloc.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <sys/statvfs.h>
#include <sys/mman.h>
#include <sys/uio.h>
#include <sys/vfs.h>
#include <dlfcn.h>
#include <execinfo.h>
#include <sys/sysinfo.h>
#include <sys/utsname.h>
#include <stdio.h>
#include <pwd.h>
#include <spawn.h>
#include <time.h>
#include <sys/wait.h>
#include <3ds.h>

#define PAGE 0x1000u

/* Anonymous memory alone: a page's alignment, zeroed, from the heap. An address asked for is a
 * hint the heap cannot follow; with MAP_FIXED it is refused. */
void* mmap(void* addr, size_t length, int prot, int flags, int fd, off_t offset) {
    (void)prot; (void)offset;
    if (!(flags & MAP_ANON) || fd != -1 || !length || (addr && (flags & MAP_FIXED))) { errno = EINVAL; return MAP_FAILED; }
    size_t n = (length + PAGE - 1) & ~(size_t)(PAGE - 1);
    void* p = memalign(PAGE, n);
    if (!p) { errno = ENOMEM; return MAP_FAILED; }
    memset(p, 0, n);
    return p;
}
/* The layer gives back the ends of a reservation it over-asked for, to align it: a part of a
 * block cannot be given back to the heap, and is kept. A whole block is freed by its start
 * (munmap of a start that malloc did not give is the caller's mistake, as with mmap's). */
int munmap(void* addr, size_t length) { (void)length; if (!addr) { errno = EINVAL; return -1; } return 0; }
int mprotect(void* addr, size_t length, int prot) { (void)addr; (void)length; (void)prot; return 0; }

void* dlopen(const char* path, int mode) { (void)path; (void)mode; return NULL; }
int dlclose(void* handle) { (void)handle; return 0; }
void* dlsym(void* handle, const char* name) { (void)handle; (void)name; return NULL; }
char* dlerror(void) { return (char*)"no libraries are opened at run time on a 3DS"; }
int dladdr(const void* addr, Dl_info* info) { (void)addr; (void)info; return 0; }

int statfs(const char* path, struct statfs* out) {
    struct statvfs v;
    if (statvfs(path, &v) != 0) return -1;
    memset(out, 0, sizeof(*out));
    out->f_bsize = (long)v.f_bsize; out->f_frsize = (long)v.f_frsize;
    out->f_blocks = v.f_blocks; out->f_bfree = v.f_bfree; out->f_bavail = v.f_bavail;
    out->f_files = v.f_files; out->f_ffree = v.f_ffree; out->f_namelen = (long)v.f_namemax;
    return 0;
}

ssize_t writev(int fd, const struct iovec* iov, int count) {
    ssize_t total = 0;
    for (int i = 0; i < count; i++) {
        ssize_t n = write(fd, iov[i].iov_base, iov[i].iov_len);
        if (n < 0) return total ? total : -1;
        total += n;
        if ((size_t)n < iov[i].iov_len) break;
    }
    return total;
}
ssize_t readv(int fd, const struct iovec* iov, int count) {
    ssize_t total = 0;
    for (int i = 0; i < count; i++) {
        ssize_t n = read(fd, iov[i].iov_base, iov[i].iov_len);
        if (n < 0) return total ? total : -1;
        total += n;
        if ((size_t)n < iov[i].iov_len) break;
    }
    return total;
}

/* The application's memory region, as the system counts it. */
int sysinfo(struct sysinfo* info) {
    memset(info, 0, sizeof(*info));
    info->mem_unit = 1;
    info->totalram = osGetMemRegionSize(MEMREGION_APPLICATION);
    info->freeram = osGetMemRegionFree(MEMREGION_APPLICATION);
    return 0;
}

int backtrace(void** buffer, int size) { (void)buffer; (void)size; return 0; }
char** backtrace_symbols(void* const* buffer, int size) { (void)buffer; (void)size; return NULL; }
void backtrace_symbols_fd(void* const* buffer, int size, int fd) { (void)buffer; (void)size; (void)fd; }

int uname(struct utsname* out) {
    memset(out, 0, sizeof(*out));
    strcpy(out->sysname, "Horizon");
    strcpy(out->nodename, "3ds");
    snprintf(out->release, sizeof(out->release), "%lu.%lu.%lu", (unsigned long)GET_VERSION_MAJOR(osGetKernelVersion()),
             (unsigned long)GET_VERSION_MINOR(osGetKernelVersion()), (unsigned long)GET_VERSION_REVISION(osGetKernelVersion()));
    strcpy(out->machine, "armv6k");
    return 0;
}

/* ---- what the layer calls of a POSIX process and its files, and newlib declares but libctru
 * does not have: a 3DS program is one process, with no users and no children. ---- */
int pause(void) { for (;;) svcSleepThread(1000000000LL); }
uid_t getuid(void) { return 0; }
struct passwd* getpwuid(uid_t uid) { (void)uid; return NULL; }   /* no home folder by a user's name: the layer falls back */
pid_t waitpid(pid_t pid, int* status, int options) { (void)pid; (void)status; (void)options; errno = ECHILD; return -1; }
int posix_spawn_file_actions_init(posix_spawn_file_actions_t* a) { (void)a; return 0; }
int posix_spawn_file_actions_destroy(posix_spawn_file_actions_t* a) { (void)a; return 0; }
int posix_spawn_file_actions_addchdir_np(posix_spawn_file_actions_t* a, const char* path) { (void)a; (void)path; return 0; }
int posix_spawnp(pid_t* pid, const char* file, const posix_spawn_file_actions_t* a, const posix_spawnattr_t* attr, char* const argv[], char* const envp[]) {
    (void)pid; (void)file; (void)a; (void)attr; (void)argv; (void)envp;
    return ENOSYS;   /* (the game's CreateProcess: no other program is started) */
}
int getpagesize(void) { return (int)PAGE; }
/* A read or a write at a place, the file's own place put back after it. */
ssize_t pread(int fd, void* buf, size_t n, off_t at) {
    off_t was = lseek(fd, 0, SEEK_CUR);
    if (was < 0 || lseek(fd, at, SEEK_SET) < 0) return -1;
    ssize_t got = read(fd, buf, n);
    int e = errno;
    lseek(fd, was, SEEK_SET);
    errno = e;
    return got;
}
ssize_t pwrite(int fd, const void* buf, size_t n, off_t at) {
    off_t was = lseek(fd, 0, SEEK_CUR);
    if (was < 0 || lseek(fd, at, SEEK_SET) < 0) return -1;
    ssize_t put = write(fd, buf, n);
    int e = errno;
    lseek(fd, was, SEEK_SET);
    errno = e;
    return put;
}
/* A file's times: the SD card's driver keeps its own, and has no call to set them. */
int futimens(int fd, const struct timespec times[2]) { (void)fd; (void)times; return 0; }
