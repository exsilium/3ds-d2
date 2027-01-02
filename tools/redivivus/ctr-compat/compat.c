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
#include <sys/lock.h>
#include <3ds.h>
#include "red-build.h"   /* RED_BUILD_ID, RED_VERSION: written by ctr-build.sh */
#include "red_core.h"    /* the seam's list: red_readpast_start, called from red_start_say below */

#define PAGE 0x1000u

#ifdef RED_PROF
/* The profiling hooks' init and dump, defined at the end of this file. */
static void red_prof_init(void);
static void red_prof_dump(void);
#endif

/* ---- the game's VirtualAlloc ----
 * The layer reserves address space with mmap(PROT_NONE), commits pages of it with mprotect,
 * decommits a page with mmap(MAP_FIXED, PROT_NONE) and releases with munmap. The game makes
 * hundreds of 64 KiB reservations and commits little of each.
 *
 * All of it is one piece of memory here, the arena, taken whole from the C library's heap when
 * the first reservation is made: a reservation is a run of its pages, begun on a 64 KiB boundary
 * as Windows' are, and committing and decommitting change what is noted of a page and nothing
 * else (a page comes to the game zeroed when it is committed). So what the game reserves has to
 * fit in the arena, and a reservation costs its whole size.
 *
 * The dearer way is the one that works. Giving each page memory as it was committed (the
 * kernel's own call at the page's address, svcControlMemory) kept reservations free, and broke
 * the game in Azahar: the emulator reads and writes a word that lies across two pages in the
 * memory under the first one and whatever follows it there, and pages given memory by calls of
 * their own are neighbours in the game's addresses and not in memory. The game unpacks its
 * archives through pointers at any byte (Storm's Decrypt takes whole words from an odd
 * address), so the bytes of such a word that belonged to the next page were written into some
 * other page instead and read back from it: a heap's first word changed with no write to its
 * address, and what was unpacked was wrong. One piece of memory has no such borders (checked
 * below, when the arena is taken). The AOT build keeps the game's memory the same way, where
 * the reason given is the console's kernel, which maps nothing at an address a program names. */
/* The main thread's stack: libctru gives a program 32 KiB unless it says otherwise, and the game
 * was written for Windows' megabyte (its path buffers alone are a quarter of a kilobyte each, a
 * few to a call). Past its end a 3DS has nothing mapped: what is written there is lost and what
 * is read back is not what was written, which showed as pointers that were nothing. */
u32 __stacksize__ = 1u << 20;
/* The application's memory: the linear heap (the screens' frame buffers and the sound's), a
 * little left with the system, and all the rest the C library's heap, which the arena is taken
 * from. libctru's own start does this, in halves or to sizes said at the build; this one, in its
 * place, sizes the heap to what the program was given, which is the console's mode's to say
 * (an ELF in Azahar has 124 MiB, of which the system's own count says 96).
 * What is left with the system is for what it takes on the program's account after the start
 * (a page for the threads' own storage at every few threads made, among others). */
u32 __ctru_heap_size = 0;
u32 __ctru_linear_heap_size = 8u << 20;
#define RED_LEFT (2u << 20)
extern u32 __ctru_heap, __ctru_linear_heap;
extern char* fake_heap_start; extern char* fake_heap_end;
void __system_allocateHeaps(void) {
    Handle limit = 0; s64 most = 0, now = 0; ResourceLimitType what = RESLIMIT_COMMIT; u32 got = 0;
    svcGetResourceLimit(&limit, CUR_PROCESS_HANDLE);
    svcGetResourceLimitLimitValues(&most, limit, &what, 1);
    svcGetResourceLimitCurrentValues(&now, limit, &what, 1);
    svcCloseHandle(limit);
    u32 left = (u32)(most - now) & ~0xFFFu;
    if (left < __ctru_linear_heap_size + RED_LEFT + (16u << 20)) svcBreak(USERBREAK_PANIC);
    __ctru_heap_size = (left - __ctru_linear_heap_size - RED_LEFT) & ~0xFFFu;
    __ctru_heap = OS_HEAP_AREA_BEGIN;
    if (R_FAILED(svcControlMemory(&got, __ctru_heap, 0, __ctru_heap_size, MEMOP_ALLOC, MEMPERM_READ | MEMPERM_WRITE))) svcBreak(USERBREAK_PANIC);
    if (R_FAILED(svcControlMemory(&__ctru_linear_heap, 0, 0, __ctru_linear_heap_size, MEMOP_ALLOC_LINEAR, MEMPERM_READ | MEMPERM_WRITE))) svcBreak(USERBREAK_PANIC);
    mappableInit(OS_MAP_AREA_BEGIN, OS_MAP_AREA_END);
    fake_heap_start = (char*)__ctru_heap;
    fake_heap_end = fake_heap_start + __ctru_heap_size;
}
/* Of the heap, what is left to malloc: the C++ library's, SDL's, the layer's own, the threads'
 * megabyte stacks. (Measured to the character screen: 22 MiB of it in use at the most, beside
 * 20 MiB the game reserved in the arena, of which it committed 18.) */
#define VM_KEEP (48u << 20)
#define VM_MOST (160u << 20)                /* the largest arena there are notes for */
enum { VM_FREE = 0, VM_RESERVED = 1, VM_COMMITTED = 2 };
static unsigned char vm_page[VM_MOST / PAGE];   /* what the game has of a page */
static uintptr_t vm_at;                         /* the arena */
static size_t vm_pages;
static size_t vm_reserved, vm_committed, vm_reserved_most, vm_committed_most, vm_said;
static size_t vm_apart; static uintptr_t vm_first_apart;
static LightLock vm_lock;
static int vm_ready;
static void vm_start(void) {
    size_t heap = (size_t)(fake_heap_end - fake_heap_start), want = heap > VM_KEEP + (8u << 20) ? heap - VM_KEEP : heap / 2;
    if (want > VM_MOST) want = VM_MOST;
    want &= ~(size_t)0xFFFF;
    void* p = memalign(0x10000, want);
    if (!p) return;
    vm_at = (uintptr_t)p; vm_pages = want / PAGE;
    /* One piece of memory: a word stored across every border between two pages is read back
     * a byte at a time from both sides of it. */
    size_t apart = 0; uintptr_t first_apart = 0;
    for (size_t i = 1; i < vm_pages; i++) {
        volatile unsigned char* b = (volatile unsigned char*)(vm_at + i * PAGE);
        *(volatile unsigned*)(b - 2) = 0xAABBCCDDu;
        if (b[-2] != 0xDD || b[-1] != 0xCC || b[0] != 0xBB || b[1] != 0xAA) { if (!apart++) first_apart = (uintptr_t)b; }
        b[-2] = 0; b[-1] = 0; b[0] = 0; b[1] = 0;
    }
    vm_apart = apart; vm_first_apart = first_apart;
}
/* (Said when the log is open: the first reservation is made before that.) */
static void vm_say(void) {
    if (!vm_at) { printf("red: the game's memory: no arena yet, of a heap of %lu KiB\n", (unsigned long)(__ctru_heap_size >> 10)); return; }
    printf("red: the game's memory: an arena of %lu KiB at %08lx, of a heap of %lu KiB\n", (unsigned long)(vm_pages * 4), (unsigned long)vm_at, (unsigned long)(__ctru_heap_size >> 10));
    if (vm_apart) printf("red: the arena is not one piece of memory: a word across a border between pages is not read back as written at %lu of them, the first at %08lx\n", (unsigned long)vm_apart, (unsigned long)vm_first_apart);
}
static void vm_enter(void) {
    if (!vm_ready) { LightLock_Init(&vm_lock); vm_ready = 1; LightLock_Lock(&vm_lock); vm_start(); return; }
    LightLock_Lock(&vm_lock);
}
static int vm_mine(const void* addr, size_t length) {
    uintptr_t a = (uintptr_t)addr;
    return vm_at && a >= vm_at && a + length <= vm_at + vm_pages * PAGE && a + length >= a && !(a & (PAGE - 1));
}
/* What a run of pages becomes. A page newly committed is zeroed, as on any system. */
static void vm_set(size_t first, size_t n, unsigned char to) {
    for (size_t i = first; i < first + n; i++) {
        unsigned char was = vm_page[i];
        if (was == to) continue;
        if (to == VM_COMMITTED) memset((void*)(vm_at + i * PAGE), 0, PAGE);
        vm_reserved += (to != VM_FREE) - (was != VM_FREE);
        vm_committed += (to == VM_COMMITTED) - (was == VM_COMMITTED);
        vm_page[i] = to;
    }
    if (vm_reserved > vm_reserved_most) vm_reserved_most = vm_reserved;
    if (vm_committed > vm_committed_most) vm_committed_most = vm_committed;
}
/* Said at each 8 MiB more reserved than ever before: what the game asks of the arena. Called
 * with the lock given back: printing takes the C library's locks, which another thread may
 * hold while it waits for this one. */
static void vm_leave(void) {
    size_t mark = vm_reserved_most / 2048, reserved = vm_reserved, committed = vm_committed;
    int say = mark > vm_said;
    if (say) vm_said = mark;
    LightLock_Unlock(&vm_lock);
    if (say) {
        struct mallinfo m = mallinfo();
        printf("red: the game's memory: %lu KiB reserved, %lu KiB of it committed, of an arena of %lu KiB; malloc has %lu KiB in use\n",
               (unsigned long)(reserved * 4), (unsigned long)(committed * 4), (unsigned long)(vm_pages * 4), (unsigned long)((m.uordblks - vm_pages * PAGE) >> 10));
    }
}
static unsigned malloc_sample_max;

/* A held bot read must stay in committed game pages, including across boundaries. */
int red_arena_read(uint32_t address, void *out, uint32_t size) {
    if (!vm_ready || !size || address + size < address) return 0;
    LightLock_Lock(&vm_lock);
    int ok = vm_at && address >= vm_at && address + size <= vm_at + vm_pages * PAGE;
    if (ok) {
        size_t last = (address + size - 1 - vm_at) / PAGE;
        for (size_t i = (address - vm_at) / PAGE; i <= last; ++i)
            if (vm_page[i] != VM_COMMITTED) { ok = 0; break; }
        if (ok) memcpy(out, (const void *)(uintptr_t)address, size);
    }
    LightLock_Unlock(&vm_lock);
    return ok;
}

/* The arena's figures, in KiB, for the port's INFO tab (include/red_core.h). */
void red_memory(unsigned* reserved, unsigned* committed, unsigned* reserved_most, unsigned* arena, unsigned* malloc_used, unsigned* heap) {
    struct mallinfo m = mallinfo();
    vm_enter();
    *reserved = (unsigned)(vm_reserved * 4); *committed = (unsigned)(vm_committed * 4); *reserved_most = (unsigned)(vm_reserved_most * 4);
    *arena = (unsigned)(vm_pages * 4);
    *malloc_used = (unsigned)((m.uordblks - vm_pages * PAGE) >> 10);
    *heap = (unsigned)(__ctru_heap_size >> 10);
    if (*malloc_used > malloc_sample_max) malloc_sample_max = *malloc_used;
    vm_leave();
}
void* mmap(void* addr, size_t length, int prot, int flags, int fd, off_t offset) {
    (void)offset;
    if (!(flags & MAP_ANON) || fd != -1 || !length) { errno = EINVAL; return MAP_FAILED; }
    size_t n = (length + PAGE - 1) / PAGE, first = (size_t)-1;
    vm_enter();
    if (addr && vm_mine(addr, n * PAGE)) {
        size_t at = ((uintptr_t)addr - vm_at) / PAGE, k = 0;
        if (flags & MAP_FIXED) first = at;   /* over what is there: the layer decommits a page so */
        else { while (k < n && vm_page[at + k] == VM_FREE) k++; if (k == n) first = at; }
    } else if (addr && (flags & MAP_FIXED)) { LightLock_Unlock(&vm_lock); errno = EINVAL; return MAP_FAILED; }
    if (first == (size_t)-1) {
        /* The first free run, begun on a 64 KiB boundary (Windows' granularity, which the layer
         * aligns every reservation to by asking for that much more and giving the ends back). */
        for (size_t at = 0; at + n <= vm_pages; at += 16) {
            size_t k = 0;
            while (k < n && vm_page[at + k] == VM_FREE) k++;
            if (k == n) { first = at; break; }
        }
        if (first == (size_t)-1) {
            static int said;
            size_t reserved = vm_reserved, committed = vm_committed;
            LightLock_Unlock(&vm_lock);
            if (said++ < 8) printf("red: no room in the arena for %lu KiB: %lu KiB of its %lu KiB are reserved (%lu KiB committed)\n", (unsigned long)((n * PAGE) >> 10),
                                   (unsigned long)(reserved * 4), (unsigned long)(vm_pages * 4), (unsigned long)(committed * 4));
            errno = ENOMEM; return MAP_FAILED;
        }
    }
    vm_set(first, n, prot == PROT_NONE ? VM_RESERVED : VM_COMMITTED);
    vm_leave();
    return (void*)(vm_at + first * PAGE);
}
int munmap(void* addr, size_t length) {
    size_t n = (length + PAGE - 1) / PAGE;
    if (!vm_mine(addr, n * PAGE)) { errno = EINVAL; return -1; }
    vm_enter();
    vm_set(((uintptr_t)addr - vm_at) / PAGE, n, VM_FREE);
    vm_leave();
    return 0;
}
/* A page made readable or writable is committed (the layer's VirtualAlloc(MEM_COMMIT)); one made
 * inaccessible keeps what it holds, as Windows' does. A 3DS program cannot refuse itself a page. */
int mprotect(void* addr, size_t length, int prot) {
    size_t n = (length + PAGE - 1) / PAGE;
    if (!vm_mine(addr, n * PAGE)) return 0;
    if (prot == PROT_NONE) return 0;
    vm_enter();
    vm_set(((uintptr_t)addr - vm_at) / PAGE, n, VM_COMMITTED);
    vm_leave();
    return 0;
}

/* The memory at an address or after it, for the layer's VirtualQuery and IsBadCodePtr (which
 * read /proc/self/maps on Linux; patches/0003): where it begins and ends and what may be done
 * with it (1 read, 2 write, 4 execute). Nothing when there is none from there on. */
int RedHostRegion(uintptr_t address, uintptr_t* start, uintptr_t* end, int* prot) {
    u32 at = (u32)address & ~(PAGE - 1);
    while (at < 0x40000000u) {
        MemInfo m; PageInfo p;
        if (R_FAILED(svcQueryMemory(&m, &p, at))) return 0;
        if (m.state != MEMSTATE_FREE) { *start = m.base_addr; *end = m.base_addr + m.size; *prot = (int)(m.perm & 7); return 1; }
        u32 next = m.base_addr + m.size;
        if (next <= at) return 0;
        at = next;
    }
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
    /* The free space is said as no more than just under 4 GiB. The game multiplies the free
     * clusters by their size in 32 bits before it makes a character, so free space of a whole
     * number of 4 GiB reads as none ("not enough room on your Hard Disk"); Azahar's card has
     * 8 GiB free exactly. The game wants 5000 bytes. */
    if (out->f_bsize > 0) {
        unsigned long long most = (0xFFFFFFFFull - 0xFFFF) / (unsigned long long)out->f_bsize;
        if (out->f_bfree > most) out->f_bfree = most;
        if (out->f_bavail > most) out->f_bavail = most;
    }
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

/* The memory the game is told the machine has: 64 MiB, as the AOT build's app tells its game
 * (src/app/ctr_game.cpp: total_phys_mb). Diablo II sizes its sprite caches from it, and with 64
 * takes its own smallest sizes (a 24 MiB cache of sprites), which the arena is sized for; told
 * what a New 3DS has, it would plan for more than there is. */
int sysinfo(struct sysinfo* info) {
    memset(info, 0, sizeof(*info));
    info->mem_unit = 1;
    info->totalram = 64u << 20;
    info->freeram = 32u << 20;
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
/* A read or a write at a place, the file's own place put back after it. newlib has neither
 * call, so each is a seek, the read or the write, and a seek back: three steps another thread
 * must not come between. The game reads its archives from two threads at once through one
 * file (its own place by read and lseek on the one, a place named each time by pread on the
 * other), and a 3DS changes threads at any call into the system: a read begun at one thread's
 * place and ended at the other's gives the wrong bytes, which the game then unpacks. So one
 * lock is held over these and over the layer's own read, write and lseek (wrapped at the link). */
/* ---- condition variables ----
 * The C and C++ libraries' (pthread_cond_*, std::condition_variable) come down to four calls of
 * libctru's, which keeps in the variable a count of the threads waiting on it: a waiter takes
 * one off before it sleeps, a wake-up clears the count and wakes the sleepers only where the
 * count says there are some, and a waiter whose time runs out puts one back. That last step
 * can put back another thread's: a waiter not yet asleep when a wake-up clears the count sleeps
 * all the same (the count is below zero again by the next waiter's doing), and when its time
 * runs out the one it puts back is that next waiter's. The count then says nobody waits, the
 * next wake-up wakes nobody, and a thread waiting with no limit of time waits for ever.
 * The layer under the game waits for everything on one variable, the game's archive thread
 * looks at it four times a second with a limit of time, and the main thread waits on it for
 * each read with none: the game stopped so while it loaded its fonts.
 *
 * Here the variable is a count of the wake-ups there have been. A waiter reads it while it
 * still holds the lock and sleeps only while it is what it read (the kernel's own compare,
 * made as it puts the thread to sleep), so a wake-up between the two is never lost; a waiter
 * may wake with no cause, which a condition variable's user has to allow for anyway.
 * (The count is 31 bits: at a thousand wake-ups a second, 24 days of one run.) */
int __wrap___syscall_cond_signal(_COND_T* cond) {
    __atomic_add_fetch((s32*)cond, 1, __ATOMIC_SEQ_CST);
    syncArbitrateAddress((s32*)cond, ARBITRATION_SIGNAL, 1);
    return 0;
}
int __wrap___syscall_cond_broadcast(_COND_T* cond) {
    __atomic_add_fetch((s32*)cond, 1, __ATOMIC_SEQ_CST);
    syncArbitrateAddress((s32*)cond, ARBITRATION_SIGNAL, -1);
    return 0;
}
int __wrap___syscall_cond_wait(_COND_T* cond, _LOCK_T* lock, uint64_t timeout_ns) {
    s32 seen = __atomic_load_n((s32*)cond, __ATOMIC_SEQ_CST);
    Result rc;
    LightLock_Unlock((LightLock*)lock);
    if (timeout_ns == UINT64_MAX) rc = syncArbitrateAddress((s32*)cond, ARBITRATION_WAIT_IF_LESS_THAN, seen + 1);
    else rc = syncArbitrateAddressWithTimeout((s32*)cond, ARBITRATION_WAIT_IF_LESS_THAN_TIMEOUT, seen + 1, (s64)timeout_ns);
    LightLock_Lock((LightLock*)lock);
    return R_DESCRIPTION(rc) == RD_TIMEOUT ? ETIMEDOUT : 0;
}
int __wrap___syscall_cond_wait_recursive(_COND_T* cond, _LOCK_RECURSIVE_T* lock, uint64_t timeout_ns) {
    if (lock->counter != 1) return EBADF;
    uint32_t tag = lock->thread_tag;
    lock->thread_tag = 0;
    lock->counter = 0;
    int err = __wrap___syscall_cond_wait(cond, &lock->lock, timeout_ns);
    lock->thread_tag = tag;
    lock->counter = 1;
    return err;
}

/* SDL's N3DSAUDIO_WaitDevice is the ELF's only direct CondVar_Wait caller.
 * Closing the device sets shutdown and joins the playback thread before
 * CloseDevice can broadcast. If no more buffers finish, let the wait loop
 * recheck shutdown itself. A timeout never skips the buffer-ready test. */
void __wrap_CondVar_Wait(CondVar* cv, LightLock* lock) {
    CondVar_WaitTimeout(cv, lock, 50000000LL);
}

/* ---- threads ----
 * libctru makes the C and C++ libraries' threads (pthread_create, std::thread) at the lowest
 * priority there is, and a 3DS runs a thread of a lower priority only while every higher one
 * sleeps or waits. The game's main thread, in places, looks again and again for what another
 * thread is to do, giving its turn away between looks (Sleep(0)) and never waiting: on Windows
 * the other thread runs all the same, here it never did, and the game stood still, some runs
 * and not others. A turn given away goes to threads of the same priority, so the game's
 * threads are made at the priority of the thread that makes them. */
/* A turn given away (sched_yield, the layer's Sleep(0)) is a tenth of a millisecond asleep.
 * The game fades its sounds and then loops "while one is playing, Sleep(0)", and a 3DS gives a
 * yielded turn to threads of the same priority alone: SDL's sound thread, of a lower one, never
 * ran, the sound never ended, and the game stood in that loop for ever after a click in its
 * menus, some runs and not others. Asleep, the thread lets every other one run. */
int __wrap_sched_yield(void) { svcSleepThread(100000); return 0; }

int __wrap___syscall_thread_create(struct __pthread_t** thread, void* (*func)(void*), void* arg, void* stack_addr, size_t stack_size) {
    if (stack_addr) return EINVAL;
    if (!stack_size) stack_size = 32 * 1024;
    s32 priority = 0x30;
    svcGetThreadPriority(&priority, CUR_THREAD_HANDLE);
    Thread t = threadCreate((ThreadFunc)func, arg, stack_size, priority, 0, false);
    if (!t) return ENOMEM;
    *thread = (struct __pthread_t*)t;
    return 0;
}

static RecursiveLock io_lock;
static int io_ready;
static void io_enter(void) { if (!io_ready) { RecursiveLock_Init(&io_lock); io_ready = 1; } RecursiveLock_Lock(&io_lock); }
ssize_t __real_read(int fd, void* buf, size_t n);
ssize_t __real_write(int fd, const void* buf, size_t n);
off_t __real_lseek(int fd, off_t at, int whence);
ssize_t __wrap_read(int fd, void* buf, size_t n) { io_enter(); ssize_t r = __real_read(fd, buf, n); RecursiveLock_Unlock(&io_lock); return r; }
ssize_t __wrap_write(int fd, const void* buf, size_t n) { io_enter(); ssize_t r = __real_write(fd, buf, n); RecursiveLock_Unlock(&io_lock); return r; }
off_t __wrap_lseek(int fd, off_t at, int whence) { io_enter(); off_t r = __real_lseek(fd, at, whence); RecursiveLock_Unlock(&io_lock); return r; }
ssize_t pread(int fd, void* buf, size_t n, off_t at) {
    io_enter();
    ssize_t got = -1;
    off_t was = __real_lseek(fd, 0, SEEK_CUR);
    if (was >= 0 && __real_lseek(fd, at, SEEK_SET) >= 0) {
        got = __real_read(fd, buf, n);
        int e = errno;
        __real_lseek(fd, was, SEEK_SET);
        errno = e;
    }
    RecursiveLock_Unlock(&io_lock);
    return got;
}
ssize_t pwrite(int fd, const void* buf, size_t n, off_t at) {
    io_enter();
    ssize_t put = -1;
    off_t was = __real_lseek(fd, 0, SEEK_CUR);
    if (was >= 0 && __real_lseek(fd, at, SEEK_SET) >= 0) {
        put = __real_write(fd, buf, n);
        int e = errno;
        __real_lseek(fd, was, SEEK_SET);
        errno = e;
    }
    RecursiveLock_Unlock(&io_lock);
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
/* What the run used, said at its end: the C library's heap and the game's arena. */
void red_end_say(void) {
    struct mallinfo m = mallinfo();
    printf("red: peak sampled malloc beside arena %u KiB\n", malloc_sample_max);
    printf("red: ended; malloc has %lu KiB in use beside the arena; the game's memory: at most %lu KiB reserved and %lu KiB committed of an arena of %lu KiB\n",
           (unsigned long)((m.uordblks - vm_pages * PAGE) >> 10), (unsigned long)(vm_reserved_most * 4), (unsigned long)(vm_committed_most * 4), (unsigned long)(vm_pages * 4));
#ifdef RED_PROF
    red_prof_dump();
#endif
}
/* ---- the screens as the console has them (a test) ----
 * A scripted run's frames are the game's own picture, before SDL puts it on a screen. With a
 * file sdmc:/3ds/3ds-d2/red/screens.txt holding a number of seconds, the two screens' frame
 * buffers are written beside it that long after the start (screens-top.raw, screens-bottom.raw:
 * width, height and format as three 32-bit words, then the buffer as it is, which a 3DS keeps
 * on its side). tools/redivivus/ctr-run.sh makes pictures of them. */
/* (The bottom screen is drawn in the buffer not shown, where it has two: the port says which it
 * drew last, and that one is written.) */
static u64 capture_at;
static const void* red_bottom_last;
void red_bottom_shown(const void* buffer) { red_bottom_last = buffer; }
void red_capture_screens(void) {
    // Capture on the drawing thread, after SDL has set up both buffers.
    if (!capture_at || svcGetSystemTick() < capture_at || !red_bottom_last) return;
    capture_at = 0;
    static const char* name[] = { RED_DIR "/screens-top.raw", RED_DIR "/screens-bottom.raw", RED_DIR "/screens-right.raw" };
    const int count = gfxIs3D() ? 3 : 2;
    for (int i = 0; i < count; i++) {
        gfxScreen_t screen = i == 1 ? GFX_BOTTOM : GFX_TOP;
        u16 w = 0, h = 0;
        u8* fb = gfxGetFramebuffer(screen, i == 2 ? GFX_RIGHT : GFX_LEFT, &w, &h);
        if (i == 1 && red_bottom_last) fb = (u8*)red_bottom_last;
        u32 head[3] = { w, h, (u32)gfxGetScreenFormat(screen) };
        size_t bpp = head[2] == GSP_RGBA8_OES ? 4 : head[2] == GSP_BGR8_OES ? 3 : 2;
        size_t bytes = (size_t)w * h * bpp;
        FILE* f = fb && bytes ? fopen(name[i], "wb") : NULL;
        int ok = f && fwrite(head, sizeof head, 1, f) == 1 && fwrite(fb, 1, bytes, f) == bytes;
        if (f && fclose(f)) ok = 0;
        if (!ok) printf("red: could not capture %s\n", name[i]);
    }
}
static void red_screens_start(void) {
    FILE* f = fopen(RED_DIR "/screens.txt", "r");
    int secs = 0;
    if (!f) return;
    if (fscanf(f, "%d", &secs) == 1 && secs > 0) capture_at = svcGetSystemTick() + (u64)secs * SYSCLOCK_ARM11;
    fclose(f);
}
/* ---- a fault made on purpose (a test) ----
 * With a file sdmc:/3ds/3ds-d2/red/fault.txt holding a number of seconds, a thread of the
 * port's own sleeps that long from the start and then writes to an address nothing is mapped
 * at (the IO page at 0x50000000): a data abort, which the session's exception handler
 * (src/app/ctr_session.cpp's on_cpu_exception, installed at start_log) is there to report in
 * the log as the "crash:" lines, with the red build's answer (src/red/red_main.cpp's
 * crash_report) as the "red: fault:" lines beside them. No game source is touched: the file is
 * written by tools/redivivus/ctr-run.sh (RED_FAULT=<seconds>), beside screens.txt, and a run
 * whose card has no such file never starts the thread. The file is read in the constructor
 * (before the game's own, which read the card's variables) and the thread made in
 * red_start_say, once the log is there and the handler installed. The store is inline assembly
 * so that it is exactly one instruction, whatever the compiler does around it. */
static int red_fault_secs;
static void red_fault_thread(void* arg) {
    svcSleepThread((s64)(uintptr_t)arg * 1000000000LL);
    asm volatile("str r0, [r1]" :: "r"(0xDEADBEEFu), "r"(0x50000000u) : "memory");
}
static void red_fault_start(void) {
    FILE* f = fopen(RED_DIR "/fault.txt", "r");
    int secs = 0;
    if (!f) return;
    if (fscanf(f, "%d", &secs) == 1 && secs > 0) red_fault_secs = secs;
    fclose(f);
}
/* Made from red_start_say, after the session's log is open and its exception handler
 * installed: a thread at the maker's priority that faults red_fault_secs seconds from here. */
static void red_fault_thread_start(void) {
    if (!red_fault_secs) return;
    s32 priority = 0x30;
    svcGetThreadPriority(&priority, CUR_THREAD_HANDLE);
    Thread t = threadCreate(red_fault_thread, (void*)(uintptr_t)red_fault_secs, 4096, priority, 0, false);
    printf("red: fault: a thread of the port's own faults in %d s (%s)\n", red_fault_secs, t ? "started" : "NOT started");
}
/* The game's own video settings, where the player has not chosen: the cheaper ones the AOT
 * build's app gives its game (src/app/ctr_game.cpp's registry_dwords): 640x480 in play, the
 * simple lights and shadows, no perspective. The game keeps its settings in the layer's
 * registry, a file; a name that is not in it yet is put under the game's key before the layer
 * reads it, and the game's own Options menu still changes and saves them. */
static void red_registry_defaults(void) {
    static const char* const path = RED_DIR "/Diablo II/Registry.ini";
    static const char* const key = "[HKEY_CURRENT_USER\\Software\\Blizzard Entertainment\\Diablo II]";
    static const char* const names[] = { "Resolution", "Light Quality", "Blended Shadows", "Perspective" };
    char* text = NULL; long size = 0;
    FILE* f = fopen(path, "rb");
    if (f) {
        fseek(f, 0, SEEK_END); size = ftell(f); fseek(f, 0, SEEK_SET);
        text = (char*)malloc((size_t)size + 1);
        if (!text || fread(text, 1, (size_t)size, f) != (size_t)size) { fclose(f); free(text); return; }
        fclose(f);
    } else {
        text = (char*)malloc(1);
        if (!text) return;
    }
    text[size] = 0;
    char add[256] = ""; int missing = 0;
    for (unsigned i = 0; i < sizeof names / sizeof names[0]; i++) {
        char line[64];
        snprintf(line, sizeof line, "\n%s=", names[i]);
        if (strstr(text, line)) continue;
        snprintf(add + strlen(add), sizeof add - strlen(add), "%s=dword:00000000\n", names[i]);
        missing++;
    }
    if (missing) {
        mkdir(RED_DIR "/Diablo II", 0777);
        const char* at = strstr(text, key);
        const char* after = at ? strchr(at, '\n') : NULL;
        f = fopen(path, "wb");
        if (f) {
            if (after) { fwrite(text, 1, (size_t)(after + 1 - text), f); fputs(add, f); fputs(after + 1, f); }
            else { fputs(key, f); fputs("\n", f); fputs(add, f); fputs(text, f); }
            fclose(f);
        }
    }
    free(text);
}
extern int __system_argc;
extern char** __system_argv;
static char* red_argv[] = { (char*)RED_DIR "/diablo2", NULL };
/* (Before every other constructor: the game's own, of its C++ objects, read these variables.
 * Run after them, the layer had already put its registry under /tmp.) */
__attribute__((constructor(101))) static void redivivus_ctr_start(void) {
    /* A program started with no arguments at all (an ELF given to an emulator, a CIA) has not
     * even its own name: the game reads argv[0]. */
    if (__system_argc < 1 || !__system_argv || !__system_argv[0]) { __system_argc = 1; __system_argv = red_argv; }
    chdir("sdmc:/");
    mkdir("/3ds", 0777);
    mkdir("/3ds/3ds-d2", 0777);
    mkdir(RED_DIR, 0777);
    setenv("D2_MPQ_DIR", "/3ds/3ds-d2/game", 0);
    setenv("D2_INSTALL_DIR", RED_DIR, 0);
    red_registry_defaults();
    /* The characters are the AOT build's own folder's (patches/0003, FOG_GetSavePath): a
     * character made or played in either build is there for the other. */
    setenv("D2_SAVE_DIR", "/3ds/3ds-d2/save/Diablo II/Save", 0);
    setenv("HOME", RED_DIR, 0);
    setenv("XDG_DATA_HOME", RED_DIR, 0);
    chdir(RED_DIR);
    /* (A scripted run, where a script is there: Win32Posix's own, D2_POSIX_SCRIPT.) */
    if (access(RED_DIR "/script.txt", F_OK) == 0) setenv("D2_POSIX_SCRIPT", RED_DIR "/script.txt", 0);
    red_screens_start();
    red_fault_start();
#ifdef RED_PROF
    red_prof_init();
#endif
}

/* What the start has to say, once there is a log to say it in. The port's one log, whichever of
 * its builds is run (sdmc:/3ds/3ds-d2/logs/game.log), is opened and closed by the port's own
 * session (src/red/red_main.cpp, src/app/ctr_session.cpp), with the lines the AOT build's has:
 * a session of this build that does not end in order is found at the next start, of either
 * build, and offered as a report. The build's name ends in "-red". */
void red_start_say(void) {
    printf("red: this is the RED build (%s, %s): the game compiled from Redivivus' source, not the AOT build's Game.exe\n", RED_BUILD_ID, RED_VERSION);
    { volatile int here = 0; printf("red: the main thread's stack is near %p, %lu KiB asked for\n", (void*)&here, (unsigned long)(__stacksize__ >> 10)); }
    printf("red: started; the heap is %lu KiB, the linear heap %lu KiB\n", (unsigned long)(__ctru_heap_size >> 10), (unsigned long)(__ctru_linear_heap_size >> 10));
    vm_say();
    red_fault_thread_start();
    red_readpast_start();   /* task 78: the read-past-the-end case, behind red/readpast.txt */
#ifdef RED_PROF
    printf("red: prof: function profiling on (the main thread alone)\n");
#endif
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

#ifdef RED_PROF
/* ---- function profiling (-finstrument-functions), issue #206 task 21 ----
 * When chosen units of the game are compiled with -finstrument-functions (RED_UNITS and
 * RED_UNIT_FLAGS in tools/redivivus/cc-skip.sh), every function's entry and exit in them calls
 * the two hooks below. They keep, per function, the calls and the time (svcGetSystemTick),
 * inclusive and exclusive, for the game's main thread alone, and write the fifty costliest to
 * sdmc:/3ds/3ds-d2/red/prof.txt when the session closes (red_at_exit).
 *
 * The hooks run on every call, so they allocate nothing and take no lock: a fixed-size
 * open-addressing hash table maps the function's address to its entry, and a fixed-size stack
 * tracks the call chain for the inclusive/exclusive split. The main thread is the one that was
 * current when red_prof_init ran (from redivivus_ctr_start, before the game's own constructors);
 * every other thread's calls are ignored. The hooks themselves are not instrumented (compat.c is
 * compiled without -finstrument-functions), so they cannot recurse.
 *
 * The switch is compile-time: RED_PROF is set only for a profiling build (ctr-build.sh reads
 * RED_PROF=1 and adds -DRED_PROF to CFLAGS); a normal build has none of this code.
 */

#define RED_PROF_TICKS_PER_SEC 268123480ULL   /* the ARM11's system tick, svcGetSystemTick */
#define RED_PROF_MAX_FUNCS 4096               /* the most functions tracked */
#define RED_PROF_HASH_SIZE 8192               /* the hash table (a power of two, twice the entries) */
#define RED_PROF_MAX_DEPTH 256                /* the deepest call chain tracked */
#define RED_PROF_TOP 50                       /* how many of the costliest are written */

typedef struct {
    uintptr_t addr;         /* the function's address (0: a free entry) */
    uint64_t calls;
    uint64_t inclusive;     /* ticks from entry to exit, the calls it made included */
    uint64_t exclusive;     /* inclusive minus what the calls it made took */
} RedProfEntry;

typedef struct {
    uintptr_t addr;
    uint64_t start;         /* the tick at this call's entry */
    uint64_t child;         /* the ticks this call's own callees took */
} RedProfFrame;

static RedProfEntry red_prof_entries[RED_PROF_MAX_FUNCS];
static uint16_t red_prof_hash[RED_PROF_HASH_SIZE];   /* entry index + 1, 0: empty */
static uint32_t red_prof_next;                        /* the next free entry */
static RedProfFrame red_prof_stack[RED_PROF_MAX_DEPTH];
static int red_prof_depth;
static Thread red_prof_main_thread;
static int red_prof_ready;

static uint32_t red_prof_hash_fn(uintptr_t addr) {
    uint32_t h = (uint32_t)(addr >> 4);
    h ^= h >> 16; h *= 0x45d9f3bu; h ^= h >> 16;
    return h & (RED_PROF_HASH_SIZE - 1);
}

static RedProfEntry* red_prof_entry(uintptr_t addr) {
    uint32_t h = red_prof_hash_fn(addr);
    for (uint32_t i = 0; i < RED_PROF_HASH_SIZE; i++) {
        uint32_t slot = (h + i) & (RED_PROF_HASH_SIZE - 1);
        uint16_t idx = red_prof_hash[slot];
        if (idx == 0) {
            if (red_prof_next >= RED_PROF_MAX_FUNCS) return NULL;
            uint32_t e = red_prof_next++;
            red_prof_entries[e].addr = addr;
            red_prof_hash[slot] = (uint16_t)(e + 1);
            return &red_prof_entries[e];
        }
        if (red_prof_entries[idx - 1].addr == addr) return &red_prof_entries[idx - 1];
    }
    return NULL;
}

void __cyg_profile_func_enter(void* this_fn, void* call_site) {
    (void)call_site;
    if (!red_prof_ready || threadGetCurrent() != red_prof_main_thread) return;
    if (red_prof_depth >= RED_PROF_MAX_DEPTH) return;
    RedProfFrame* f = &red_prof_stack[red_prof_depth++];
    f->addr = (uintptr_t)this_fn;
    f->start = svcGetSystemTick();
    f->child = 0;
}

void __cyg_profile_func_exit(void* this_fn, void* call_site) {
    (void)call_site;
    if (!red_prof_ready || threadGetCurrent() != red_prof_main_thread) return;
    if (red_prof_depth <= 0) return;
    uint64_t now = svcGetSystemTick();
    /* The exit may not match the top of the stack (a call chain left by a longjmp, say): find
     * the frame this address began, and drop the ones above it. */
    int at = red_prof_depth - 1;
    while (at >= 0 && red_prof_stack[at].addr != (uintptr_t)this_fn) at--;
    if (at < 0) { red_prof_depth = 0; return; }
    red_prof_depth = at;
    RedProfFrame* f = &red_prof_stack[at];
    uint64_t inclusive = now - f->start;
    uint64_t exclusive = inclusive - f->child;
    RedProfEntry* e = red_prof_entry(f->addr);
    if (e) { e->calls++; e->inclusive += inclusive; e->exclusive += exclusive; }
    if (at > 0) red_prof_stack[at - 1].child += inclusive;
}

static void red_prof_init(void) {
    red_prof_main_thread = threadGetCurrent();
    red_prof_ready = 1;
}

static int red_prof_cmp(const void* a, const void* b) {
    const RedProfEntry* ea = (const RedProfEntry*)a;
    const RedProfEntry* eb = (const RedProfEntry*)b;
    if (ea->inclusive != eb->inclusive) return ea->inclusive < eb->inclusive ? 1 : -1;
    return ea->exclusive < eb->exclusive ? 1 : -1;
}

static void red_prof_dump(void) {
    if (!red_prof_ready) return;
    static RedProfEntry sorted[RED_PROF_MAX_FUNCS];
    uint32_t n = 0;
    for (uint32_t i = 0; i < red_prof_next; i++)
        if (red_prof_entries[i].addr != 0) sorted[n++] = red_prof_entries[i];
    qsort(sorted, n, sizeof(RedProfEntry), red_prof_cmp);
    FILE* f = fopen(RED_DIR "/prof.txt", "w");
    if (!f) { printf("red: prof: cannot write %s/prof.txt\n", RED_DIR); return; }
    uint32_t top = n < RED_PROF_TOP ? n : RED_PROF_TOP;
    fprintf(f, "red prof: %u functions tracked on the main thread, the %u costliest by inclusive time\n", n, top);
    fprintf(f, "ticks at %llu a second; inclusive has the calls a function made, exclusive not\n\n",
            (unsigned long long)RED_PROF_TICKS_PER_SEC);
    fprintf(f, "%10s %12s %12s %14s  %s\n", "calls", "incl ms", "excl ms", "incl/call us", "address");
    for (uint32_t i = 0; i < top; i++) {
        double incl_ms = (double)sorted[i].inclusive * 1000.0 / (double)RED_PROF_TICKS_PER_SEC;
        double excl_ms = (double)sorted[i].exclusive * 1000.0 / (double)RED_PROF_TICKS_PER_SEC;
        double per_call_us = sorted[i].calls
            ? (double)sorted[i].inclusive * 1000000.0 / (double)RED_PROF_TICKS_PER_SEC / (double)sorted[i].calls : 0.0;
        fprintf(f, "%10llu %12.3f %12.3f %14.1f  0x%08lx\n",
                (unsigned long long)sorted[i].calls, incl_ms, excl_ms, per_call_us,
                (unsigned long)sorted[i].addr);
    }
    fclose(f);
    printf("red: prof: %u functions tracked, the top %u written to %s/prof.txt\n", n, top, RED_DIR);
}
#endif
