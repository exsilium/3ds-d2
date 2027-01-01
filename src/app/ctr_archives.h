// The game's archives as a number: the set of .mpq files in a folder, by their names' lengths
// and their sizes. The sprite headers kept on the card between runs (game/sprite_headers.h) are
// this copy of the game's and no other's: a file kept for another signature is not used.
// The app's own, for both cores.
#ifndef D2_APP_CTR_ARCHIVES_H
#define D2_APP_CTR_ARCHIVES_H

#include <cstdint>
#include <cstring>
#include <string>

#include <dirent.h>
#include <strings.h>
#include <sys/stat.h>

namespace archive_set {

inline uint64_t signature(const std::string &game_dir)
{
    uint64_t sig = 0;
    if (DIR *d = opendir(game_dir.c_str())) {
        while (const dirent *e = readdir(d)) {
            const size_t n = std::strlen(e->d_name);
            struct stat st;
            if (n > 4 && strcasecmp(e->d_name + n - 4, ".mpq") == 0 && stat((game_dir + "/" + e->d_name).c_str(), &st) == 0)
                sig += ((uint64_t)st.st_size + n) * 1099511628211ull;
        }
        closedir(d);
    }
    return sig;
}

}  // namespace archive_set

#endif
