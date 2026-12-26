/**
 * The build half of the kernel rules, one text for every target. It stands after the variant block
 * and sets the compiler and linker flags on top of it, the kmain file of a run (TEST), the library
 * sources (arch/, drivers/ and src/ in the workspace and its parts) and the targets kcheck and
 * kernel. make test runs kcheck first, and every boot test when no test is named. kernel converts
 * the linked image when KOBJCOPY is set.
 * Each recipe is one sh command line (dash on Ubuntu): a tab starts every recipe line and a space
 * and a backslash continue it. Compiler, linker and converter output is shown through show_errors,
 * so a failure prints a bounded context and then its FAIL line. The text holds no template
 * placeholder. The boot rules (InventionKernelScaffoldBoot.ts) follow it and use its names.
 */
export const KERNEL_BUILD_RULES = `
KCFLAGS = $(KARCH_CFLAGS) -std=gnu11 -ffreestanding -fno-stack-protector -fno-pic -fno-asynchronous-unwind-tables -fcf-protection=none -fno-tree-loop-distribute-patterns -nostdlib -O2 -Wall -Wextra -Werror -Isrc -Iarch -Idrivers
KLDFLAGS = $(KARCH_LDFLAGS) -T arch/linker.ld -z noexecstack
# TEST counts only when given as an argument: test runners such as vitest export TEST=true.
BOOT_TEST := $(strip $(if $(filter command file override,$(firstword $(origin TEST))),$(TEST)))
ifeq ($(BOOT_TEST),kernel)
$(error TEST=kernel is reserved: plain make boot runs the real kernel)
endif
ifneq ($(BOOT_TEST),)
BOOT_NAME := $(BOOT_TEST)
BOOT_MAIN := tests/boot_$(BOOT_TEST).c
EXPECT := tests/boot_$(BOOT_TEST).expect
KERNEL ?= build/boot_$(BOOT_TEST).elf
else
BOOT_NAME := kernel
BOOT_MAIN := src/kmain.c
EXPECT := tests/boot_kernel.expect
KERNEL ?= build/kernel.elf
endif
KLIB_SRCS := $(filter-out arch/boot.S,$(wildcard arch/*.S arch/*.c)) $(wildcard drivers/*.S drivers/*.c) $(filter-out src/kmain.c,$(wildcard src/*.c))
PART_BOOT := $(foreach p,$(PARTS),$(filter-out $(p)/arch/boot.S,$(wildcard $(p)/arch/*.S $(p)/arch/*.c $(p)/drivers/*.S $(p)/drivers/*.c)))
KCHECK := $(wildcard $(patsubst tests/test_%.c,src/%.c,$(filter tests/test_%.c,$(TESTS))))
# A shell function: at most 1500 bytes of its input go to stderr, and the last line is ended.
SHOW_ERRORS = show_errors() { text=$$(head -c 1500); [ -z "$$text" ] || printf '%s\\n' "$$text" >&2; }

.PHONY: kcheck kernel

kcheck:
\t@set -e; $(SHOW_ERRORS); for s in $(KCHECK); do \\
\t\tout=$$($(CC) $(KCFLAGS) -S -o /dev/null $$s 2>&1) || { \\
\t\t\tprintf '%s\\n' "$$out" | show_errors; \\
\t\t\techo "FAIL kcheck $$s: it does not compile for the kernel ($(KARCH_BITS), freestanding)" >&2; exit 1; \\
\t\t}; \\
\tdone

test: kcheck
ifeq ($(GOALS)$(findstring command line,$(origin TESTS)),)
test: boot-all
endif

kernel:
\t@set -e; $(SHOW_ERRORS); \\
\ttest -f $(BOOT_MAIN) || { echo "FAIL boot $(BOOT_NAME): missing $(BOOT_MAIN)" >&2; exit 1; }; \\
\tmkdir -p build; kb=$$(mktemp -d build/kernel.XXXXXX); trap 'rm -rf $$kb' EXIT; trap 'exit 1' INT TERM HUP; \\
\tmkdir $$kb/obj; \\
\tfor s in arch/boot.S $(BOOT_MAIN); do \\
\t\t$(CC) $(KCFLAGS) -c $$s -o $$kb/$$(basename $$s).o 2>$$kb/cc.err || { \\
\t\t\tshow_errors <$$kb/cc.err; echo "FAIL boot $(BOOT_NAME): $$s does not compile" >&2; exit 1; \\
\t\t}; \\
\tdone; \\
\tfor s in $(KLIB_SRCS); do \\
\t\to=$$kb/obj/$$(echo $$s | tr / _).o; \\
\t\t$(CC) $(KCFLAGS) -c $$s -o $$o 2>$$o.err || rm -f $$o; \\
\tdone; \\
\tfor s in $(PART_BOOT) $(PART_SRCS); do \\
\t\td=$$(dirname $$(dirname $$s)); o=$$kb/obj/$$(echo $$s | tr / _).o; \\
\t\t$(CC) -I$$d/src -I$$d/arch -I$$d/drivers $(KCFLAGS) -c $$s -o $$o 2>$$o.err || rm -f $$o; \\
\tdone; \\
\tobjs=$$(ls $$kb/obj/*.o 2>/dev/null || true); \\
\tlib=; if [ -n "$$objs" ]; then ar rcs $$kb/libkernel.a $$objs; lib=$$kb/libkernel.a; fi; \\
\tif ! $(LD) $(KLDFLAGS) -o $$kb/kernel.elf $$kb/boot.S.o $$kb/$$(basename $(BOOT_MAIN)).o $$lib 2>$$kb/ld.err; then \\
\t\tfor e in $$kb/obj/*.err; do head -n 5 $$e; done 2>/dev/null | cut -c1-200 | show_errors; \\
\t\tshow_errors <$$kb/ld.err; \\
\t\techo "FAIL boot $(BOOT_NAME): the kernel does not link" >&2; exit 1; \\
\tfi; \\
\timage=$$kb/kernel.elf; \\
\tif [ -n "$(if $(strip $(KOBJCOPY)),yes)" ]; then \\
\t\timage=$$kb/kernel.img; \\
\t\t$(KOBJCOPY) $$kb/kernel.elf $$image >$$kb/objcopy.out 2>&1 && test -s $$image || { \\
\t\t\tshow_errors <$$kb/objcopy.out; \\
\t\t\techo "FAIL boot $(BOOT_NAME): the kernel image cannot be converted for QEMU" >&2; exit 1; \\
\t\t}; \\
\tfi; \\
\tmkdir -p "$$(dirname "$(KERNEL)")"; mv $$image "$(KERNEL)"
`;
