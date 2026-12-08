#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <stdint.h>
#include <stdlib.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <unistd.h>

struct file_identity {
    uint64_t device, inode, links, size;
    uint32_t owner, mode;
};

struct filesystem_capacity {
    uint64_t fragment, blocks, available, inodes, available_inodes;
};

static void fill_identity(struct file_identity *result, const struct stat *info) {
    result->device = info->st_dev;
    result->inode = info->st_ino;
    result->links = info->st_nlink;
    result->size = info->st_size;
    result->owner = info->st_uid;
    result->mode = info->st_mode;
}

int mdg_identity(const char *path, int follow, struct file_identity *result) {
    struct stat info;
    if ((follow ? stat(path, &info) : lstat(path, &info)) != 0)
        return -errno;
    fill_identity(result, &info);
    return 0;
}

int mdg_open(const char *path, int operation, struct file_identity *result) {
    int flags = (operation == 0 ? O_RDONLY : O_RDWR | O_CREAT)
        | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK;
    if (operation == 2)
        flags |= O_EXCL;
    int descriptor = open(path, flags, 0600);
    if (descriptor < 0)
        return -errno;
    struct stat info;
    if (fstat(descriptor, &info) != 0) {
        int error = errno;
        close(descriptor);
        return -error;
    }
    fill_identity(result, &info);
    return descriptor;
}

int mdg_capacity(const char *path, struct filesystem_capacity *result) {
    struct statvfs info;
    if (statvfs(path, &info) != 0)
        return -errno;
    result->fragment = info.f_frsize;
    result->blocks = info.f_blocks;
    result->available = info.f_bavail;
    result->inodes = info.f_files;
    result->available_inodes = info.f_favail;
    return 0;
}

int mdg_peer_is_root(int descriptor) {
    struct ucred peer;
    socklen_t length = sizeof(peer);
    return getsockopt(descriptor, SOL_SOCKET, SO_PEERCRED, &peer, &length) == 0
        && length == sizeof(peer) && peer.uid == 0;
}
