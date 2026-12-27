/* <sys/uio.h> for the 3DS (issue #206): iovec, and writev and readv as one write or read a
 * piece (compat.c). */
#ifndef REDIVIVUS_CTR_SYS_UIO_H
#define REDIVIVUS_CTR_SYS_UIO_H
#include <stddef.h>
#include <sys/types.h>
#ifdef __cplusplus
extern "C" {
#endif
struct iovec { void* iov_base; size_t iov_len; };
ssize_t writev(int fd, const struct iovec* iov, int count);
ssize_t readv(int fd, const struct iovec* iov, int count);
#ifdef __cplusplus
}
#endif
#endif
