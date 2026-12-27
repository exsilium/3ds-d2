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
#include <sys/stat.h>
#include <3ds.h>

#define PAGE 0x1000u

/* Anonymous memory alone: a page's alignment, zeroed, from the heap. An address asked for is a
 * hint the heap cannot follow; with MAP_FIXED it is refused. */
void* mmap(void* addr, size_t length, int prot, int flags, int fd, off_t offset) {
    (void)prot; (void)offset;
    if (!(flags & MAP_ANON) || fd != -1 || !length || (addr && (flags & MAP_FIXED))) { errno = EINVAL; return MAP_FAILED; }
    size_t n = (length + PAGE - 1) & ~(size_t)(PAGE - 1);
    void* p = memalign(PAGE, n);
    {   /* (What the game asks for, while the red build's memory is being worked out: the first of them, and every one refused.) */
        static int said, total_kib;
        if (p) total_kib += (int)(n >> 10);
        if (!p || said++ < 40) printf("red: mmap %lu KiB at %p prot %d -> %p (given so far %d KiB; heap free %lu KiB)\n", (unsigned long)(n >> 10), addr, prot, p, total_kib, (unsigned long)(mallinfo().fordblks >> 10));
    }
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

/* ---- the start ----
 * Before the game's main: where it finds the game's files and keeps its own, said as the
 * variables its layer reads on any other system (a 3DS program is started with none), and what
 * it prints kept in a file, a line at a time, since there is no terminal to print to.
 * The folders are the port's own on the SD card (/3ds/3ds-d2): the game's files where the
 * AOT build reads them, the red build's own beside them. */
/* (Said from the card's root, with no "sdmc:" before them: the layer takes a colon in a path
 * for a Windows drive's, and newlib has no device of that name. The card is made the place a
 * path without a device is read from.) */
#define RED_DIR "/3ds/3ds-d2/red"
extern int __system_argc;
extern char** __system_argv;
static char* red_argv[] = { (char*)RED_DIR "/diablo2", NULL };
__attribute__((constructor)) static void redivivus_ctr_start(void) {
    /* A program started with no arguments at all (an ELF given to an emulator, a CIA) has not
     * even its own name: the game reads argv[0]. */
    if (__system_argc < 1 || !__system_argv || !__system_argv[0]) { __system_argc = 1; __system_argv = red_argv; }
    chdir("sdmc:/");
    mkdir("/3ds", 0777);
    mkdir("/3ds/3ds-d2", 0777);
    mkdir(RED_DIR, 0777);
    setenv("D2_MPQ_DIR", "/3ds/3ds-d2/game", 0);
    setenv("D2_INSTALL_DIR", RED_DIR, 0);
    setenv("HOME", RED_DIR, 0);
    setenv("XDG_DATA_HOME", RED_DIR, 0);
    chdir(RED_DIR);
    /* (A scripted run, where a script is there: Win32Posix's own, D2_POSIX_SCRIPT.) */
    if (access(RED_DIR "/script.txt", F_OK) == 0) setenv("D2_POSIX_SCRIPT", RED_DIR "/script.txt", 0);
    if (freopen(RED_DIR "/log.txt", "w", stdout)) setvbuf(stdout, NULL, _IOLBF, 0);
    if (freopen(RED_DIR "/err.txt", "w", stderr)) setvbuf(stderr, NULL, _IONBF, 0);
    printf("red: started; application memory %lu KiB, free %lu KiB\n",
           (unsigned long)(osGetMemRegionSize(MEMREGION_APPLICATION) >> 10), (unsigned long)(osGetMemRegionFree(MEMREGION_APPLICATION) >> 10));
}

/* ---- a path with a device newlib does not know ----
 * newlib's mkdir (and its kin) index their table of devices with what the lookup returns, and
 * the lookup returns -1 for a name before a colon that is no device's: a read far outside the
 * table, not an error. The layer makes such paths where it takes a Windows one for its own. The
 * calls are wrapped at the link (-Wl,--wrap): a path whose device is unknown is refused as one
 * that is not there, and said once in the log. */
#include <sys/iosupport.h>
static int red_known(const char* what, const char* path) {
    if (!path) { errno = EFAULT; return 0; }
    const char* colon = strchr(path, ':');
    if (!colon || FindDevice(path) >= 0) return 1;
    static int said;
    if (said++ < 20) printf("red: %s of \"%s\": no such device\n", what, path);
    errno = ENODEV;
    return 0;
}
int __real_mkdir(const char* path, mode_t mode);
int __wrap_mkdir(const char* path, mode_t mode) { return red_known("mkdir", path) ? __real_mkdir(path, mode) : -1; }

/* The folder the program is in, as the layer can use it: newlib says it with its device
 * ("sdmc:/3ds/..."), and the layer, which knows no devices, puts a "/" before that and takes the
 * colon for a drive's. Said from the card's root instead, which newlib reads the same way while
 * the card is the device a path without one is read from. */
char* __real_getcwd(char* buf, size_t size);
char* __wrap_getcwd(char* buf, size_t size) {
    char* got = __real_getcwd(buf, size);
    if (!got) return NULL;
    char* colon = strchr(got, ':');
    if (colon && colon[1] == '/' && !memchr(got, '/', (size_t)(colon - got))) memmove(got, colon + 1, strlen(colon + 1) + 1);
    return got;
}
