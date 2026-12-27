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

/* ---- the game's VirtualAlloc ----
 * The layer reserves address space with mmap(PROT_NONE), commits pages of it with mprotect,
 * decommits a page with mmap(MAP_FIXED, PROT_NONE) and releases with munmap: on a system with
 * virtual memory a reservation costs nothing until a page of it is touched. The game makes
 * hundreds of 64 KiB reservations and commits little of each, so backing every reservation with
 * real memory runs a 3DS out before the title screen.
 *
 * Here a reservation is address space alone, in a region above the C library's heap, and a page
 * is given real memory when it is committed and gives it back when it is decommitted, by the
 * kernel's own call (svcControlMemory at the page's address). The C library's heap and the
 * linear heap are said small (below), so that what the application has is the pages' to take. */
u32 __ctru_heap_size = 48u << 20;          /* newlib's malloc: the C++ library's, SDL's, the layer's own */
u32 __ctru_linear_heap_size = 8u << 20;    /* the screens' frame buffers and the sound's */
#define VM_SPAN (96u << 20)                /* address space for reservations: more than the memory there is */
#define VM_PAGES (VM_SPAN / PAGE)
enum { VM_FREE = 0, VM_RESERVED = 1, VM_COMMITTED = 2 };
static unsigned char vm_page[VM_PAGES];
static LightLock vm_lock;
static int vm_ready;
static uintptr_t vm_base(void) { return 0x08000000u + __ctru_heap_size; }
static void vm_enter(void) { if (!vm_ready) { LightLock_Init(&vm_lock); vm_ready = 1; } LightLock_Lock(&vm_lock); }
static int vm_mine(const void* addr, size_t length) {
    uintptr_t a = (uintptr_t)addr;
    return a >= vm_base() && a + length <= vm_base() + VM_SPAN && a + length >= a && !(a & (PAGE - 1));
}
/* Pages first..first+n given real memory where they have none, a run at a time; zeroed. */
static int vm_commit(size_t first, size_t n) {
    for (size_t i = first; i < first + n;) {
        if (vm_page[i] == VM_COMMITTED) { i++; continue; }
        size_t k = i;
        while (k < first + n && vm_page[k] != VM_COMMITTED) k++;
        u32 at = (u32)(vm_base() + i * PAGE), got = 0;
        Result rc = svcControlMemory(&got, at, 0, (u32)((k - i) * PAGE), MEMOP_ALLOC, MEMPERM_READ | MEMPERM_WRITE);
        if (R_FAILED(rc)) {
            static int said;
            if (said++ < 8) printf("red: no memory for %lu KiB of the game's pages at %08lx: the kernel says %08lx (the application's free: %lu KiB)\n", (unsigned long)(((k - i) * PAGE) >> 10), (unsigned long)at, (unsigned long)rc, (unsigned long)(osGetMemRegionFree(MEMREGION_APPLICATION) >> 10));
            return 0;
        }
        memset((void*)at, 0, (k - i) * PAGE);
        for (; i < k; i++) vm_page[i] = VM_COMMITTED;
    }
    return 1;
}
static void vm_decommit(size_t first, size_t n) {
    for (size_t i = first; i < first + n;) {
        if (vm_page[i] != VM_COMMITTED) { i++; continue; }
        size_t k = i;
        while (k < first + n && vm_page[k] == VM_COMMITTED) k++;
        u32 at = (u32)(vm_base() + i * PAGE), got = 0;
        /* (No permissions named for a free, as libctru's own frees name none: the kernel refuses any other word here.) */
        Result rc = svcControlMemory(&got, at, 0, (u32)((k - i) * PAGE), MEMOP_FREE, 0);
        if (R_FAILED(rc)) { static int said; if (said++ < 8) printf("red: %lu KiB at %08lx were not given back: the kernel says %08lx\n", (unsigned long)(((k - i) * PAGE) >> 10), (unsigned long)at, (unsigned long)rc); }
        for (; i < k; i++) vm_page[i] = VM_RESERVED;
    }
}
void* mmap(void* addr, size_t length, int prot, int flags, int fd, off_t offset) {
    (void)offset;
    if (!(flags & MAP_ANON) || fd != -1 || !length) { errno = EINVAL; return MAP_FAILED; }
    size_t n = (length + PAGE - 1) / PAGE, first = VM_PAGES;
    vm_enter();
    if (addr && vm_mine(addr, n * PAGE)) {
        size_t at = ((uintptr_t)addr - vm_base()) / PAGE, k = 0;
        if (flags & MAP_FIXED) first = at;   /* over what is there: the layer decommits a page so */
        else { while (k < n && vm_page[at + k] == VM_FREE) k++; if (k == n) first = at; }
    } else if (addr && (flags & MAP_FIXED)) { LightLock_Unlock(&vm_lock); errno = EINVAL; return MAP_FAILED; }
    if (first == VM_PAGES) {
        /* The first free run, begun on a 64 KiB boundary (Windows' granularity, which the layer
         * aligns every reservation to by asking for that much more and giving the ends back). */
        for (size_t at = 0; at + n <= VM_PAGES; at += 16) {
            size_t k = 0;
            while (k < n && vm_page[at + k] == VM_FREE) k++;
            if (k == n) { first = at; break; }
        }
        if (first == VM_PAGES) { LightLock_Unlock(&vm_lock); printf("red: no address space for a reservation of %lu KiB\n", (unsigned long)((n * PAGE) >> 10)); errno = ENOMEM; return MAP_FAILED; }
    }
    void* p = (void*)(vm_base() + first * PAGE);
    if (prot == PROT_NONE) {
        vm_decommit(first, n);
        for (size_t i = first; i < first + n; i++) vm_page[i] = VM_RESERVED;
    } else {
        for (size_t i = first; i < first + n; i++) if (vm_page[i] == VM_FREE) vm_page[i] = VM_RESERVED;
        if (!vm_commit(first, n)) { LightLock_Unlock(&vm_lock); errno = ENOMEM; return MAP_FAILED; }
    }
    LightLock_Unlock(&vm_lock);
    return p;
}
int munmap(void* addr, size_t length) {
    size_t n = (length + PAGE - 1) / PAGE;
    if (!vm_mine(addr, n * PAGE)) { errno = EINVAL; return -1; }
    size_t first = ((uintptr_t)addr - vm_base()) / PAGE;
    vm_enter();
    vm_decommit(first, n);
    memset(vm_page + first, VM_FREE, n);
    LightLock_Unlock(&vm_lock);
    return 0;
}
/* A page made readable or writable is committed (the layer's VirtualAlloc(MEM_COMMIT)); one made
 * inaccessible keeps what it holds, as Windows' does. A 3DS program cannot refuse itself a page. */
int mprotect(void* addr, size_t length, int prot) {
    size_t n = (length + PAGE - 1) / PAGE;
    if (!vm_mine(addr, n * PAGE)) return 0;
    if (prot == PROT_NONE) return 0;
    size_t first = ((uintptr_t)addr - vm_base()) / PAGE;
    vm_enter();
    for (size_t i = first; i < first + n; i++) if (vm_page[i] == VM_FREE) vm_page[i] = VM_RESERVED;
    int ok = vm_commit(first, n);
    LightLock_Unlock(&vm_lock);
    if (!ok) { errno = ENOMEM; return -1; }
    return 0;
}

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
/* What the run used, said at its end: the C library's heap and the game's pages. */
static void red_at_exit(void) {
    struct mallinfo m = mallinfo();
    size_t reserved = 0, committed = 0;
    for (size_t i = 0; i < VM_PAGES; i++) { if (vm_page[i]) reserved++; if (vm_page[i] == VM_COMMITTED) committed++; }
    printf("red: ended; heap %lu KiB in use of %lu KiB taken from its %lu; the game's pages: %lu KiB committed of %lu KiB reserved; the application's free: %lu KiB\n",
           (unsigned long)(m.uordblks >> 10), (unsigned long)(m.arena >> 10), (unsigned long)(__ctru_heap_size >> 10),
           (unsigned long)(committed * 4), (unsigned long)(reserved * 4), (unsigned long)(osGetMemRegionFree(MEMREGION_APPLICATION) >> 10));
}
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
    atexit(red_at_exit);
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
