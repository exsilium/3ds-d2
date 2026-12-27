/* <sys/ucontext.h> for the 3DS (issue #206): there is no signal context to read. The layer's
 * crash handler names the type; it takes its branch for a system it does not know. */
#ifndef REDIVIVUS_CTR_SYS_UCONTEXT_H
#define REDIVIVUS_CTR_SYS_UCONTEXT_H
typedef struct { int unused; } ucontext_t;
#endif
