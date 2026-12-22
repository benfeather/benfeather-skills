// Temporary (#218): preloaded into Godot, records forks, exit() calls, and who prints the
// allocator lines, each with its process, thread and stack.
#define _GNU_SOURCE
#undef _FORTIFY_SOURCE
#include <dlfcn.h>
#include <execinfo.h>
#include <fcntl.h>
#include <spawn.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/syscall.h>
#include <time.h>
#include <unistd.h>

static void note(const char *what, int stack) {
	const char *dir = getenv("PROBE_FILE");
	if (!dir) return;
	int fd = open(dir, O_WRONLY | O_CREAT | O_APPEND | O_CLOEXEC, 0644);
	if (fd < 0) return;
	struct timespec t;
	clock_gettime(CLOCK_MONOTONIC, &t);
	char line[1024];
	int n = snprintf(line, sizeof line, "[%ld.%03ld pid=%d ppid=%d tid=%ld] %s\n", (long)t.tv_sec,
			t.tv_nsec / 1000000, getpid(), getppid(), (long)syscall(SYS_gettid), what);
	if (n > (int)sizeof line) n = sizeof line;
	write(fd, line, n);
	if (stack) {
		void *at[48];
		backtrace_symbols_fd(at, backtrace(at, 48), fd);
	}
	close(fd);
}

__attribute__((constructor)) static void begin(void) {
	void *warm[2];
	backtrace(warm, 2);
	note("start", 0);
}
__attribute__((destructor)) static void end(void) { note("probe destructor", 0); }

static int seen(const char *format, va_list args) {
	char text[2048];
	va_list copy;
	va_copy(copy, args);
	vsnprintf(text, sizeof text, format, copy);
	va_end(copy);
	if (!strstr(text, "PagedAllocator") && !strstr(text, "Unreferenced static")) return 0;
	note(text, 1);
	return 1;
}

int vfprintf(FILE *file, const char *format, va_list args) {
	static int (*real)(FILE *, const char *, va_list);
	if (!real) real = dlsym(RTLD_NEXT, "vfprintf");
	if (file == stderr) seen(format, args);
	return real(file, format, args);
}
int __vfprintf_chk(FILE *file, int flag, const char *format, va_list args) {
	static int (*real)(FILE *, int, const char *, va_list);
	if (!real) real = dlsym(RTLD_NEXT, "__vfprintf_chk");
	if (file == stderr) seen(format, args);
	return real(file, flag, format, args);
}
void exit(int code) {
	static void (*real)(int) __attribute__((noreturn));
	if (!real) real = dlsym(RTLD_NEXT, "exit");
	char text[64];
	snprintf(text, sizeof text, "exit(%d)", code);
	note(text, 1);
	real(code);
}
pid_t fork(void) {
	static pid_t (*real)(void);
	if (!real) real = dlsym(RTLD_NEXT, "fork");
	note("fork", 1);
	return real();
}
