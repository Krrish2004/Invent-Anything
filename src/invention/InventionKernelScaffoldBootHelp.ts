/**
 * The last part of the comment at the top of the kernel Makefile: what a builder must know to write
 * a boot test and to read its verdict. Comment lines only, in the order of a run: the exit status,
 * the expect file, the failure line, TEST; then the per-test QEMU arguments, the frame request,
 * the frame files, the boot harness (REA_BOOT, .rea-boot.mk, DEBUG=1) and the host tool.
 * InventionKernelScaffoldBoot.ts holds the rules these paragraphs describe.
 */
export const KERNEL_BOOT_HELP = `# A run ends when the kernel calls qemu_exit(code) (arch/qemu_exit.h). QEMU then exits with status
# 2*code+1: qemu_exit(0) gives 1, the only status that passes. Use failure codes 1 to 61 (statuses
# 3 to 123): higher statuses are also what timeout and signals report. A code above 126 counts as
# 126 (status 253). 255 means kmain returned, 0 that the machine reset (often a triple fault), 124
# or 137 that BOOT_TIMEOUT (seconds, default 20) ended the run.
# After status 1 the expect file is checked: each line that is not blank must be found, as a
# substring, in a serial line of its own, in order. Extra serial output is allowed; a file with no
# such line fails. Write lines that cannot match by accident (not ok contains ok).
# A failed run prints the end of the serial output and, last, one line: FAIL boot <name>: <reason>.
# TEST counts only as a make argument (never from the environment), and TEST=kernel is reserved.
#
# tests/boot_<name>.qemu (tests/boot_kernel.qemu for the real kernel) attaches devices: it holds
# extra QEMU arguments, one per line. A line is taken as written once the spaces, tabs and CR at
# its ends are dropped: no quotes, no shell expansion, inner spaces stay. Blank lines and lines that
# start with # are skipped. An option and its value are two lines (-m, then 64M). The arguments go
# to QEMU in file order, after the fixed ones that make qemu-args prints.
# Refused, each with its line number and before anything is built: an option that the boot run
# sets itself (-kernel -serial -monitor -qmp -display -daemonize -D -d -S -s -gdb -pidfile
# -nographic -curses -qmp-pretty -mon -vnc -spice -trace, also when written with two dashes), an option
# with its value on the same line, and a value that puts a character device on stdio (stdio,
# mon:stdio or backend=stdio), which the boot run keeps for the serial port.
#
# A serial line that is FRAME, or that starts with FRAME and a space, is a frame request: the
# kernel asks for a check of what its display shows. Print no other line of that shape. A request
# that no frame file answers fails the run, whatever its exit status.
# arch/frame.h gives frame_request(name), which prints that line and waits for the one byte the
# boot run sends once the picture is taken. arch/mmio.h gives mmio_read8, mmio_read16, mmio_read32,
# mmio_write8, mmio_write16 and mmio_write32 for device memory.
#
# tests/boot_<name>.frame holds the checks of the frame <name>, the name of the boot test
# (tests/boot_kernel.frame for the real kernel); a further frame <frame> of the same test has
# tests/boot_<name>.<frame>.frame. A frame file whose frame the kernel never requests fails the
# run, and so does a request that no frame file answers. Failed frame checks keep the PPM, a
# PNG and a text description.
#
# tests/boot_<name>.trace lists QEMU trace events, one name per line, in the order they must occur.
# Use ia invention-boot --list-trace <pattern> with the same QEMU binary to find event names.
# tests/boot_<name>.tests lists guest tests, one name per line. Each must print a whole serial line
# TEST <name> ok. A TEST <name> FAIL <text> line, a missing or unlisted test, or a duplicate fails.
# tests/boot_<name>.dialog holds expect <text>, send <text> and send-hex <bytes> lines. An expect
# waits for serial output. A send writes its text and a newline. A send-hex writes the given bytes.
# tests/boot_<name>.image builds one cpio initrd. Use program <guest-path> <source> [<source> ...]
# to compile guest programs and file <guest-path> <workspace-path> to include files.
# tests/boot_<name>.sweep tests every combination of smp, mem, icount and seed axes, up to 16
# variants. Each variant has its own boot time limit. The boot fails if any variant fails.
#
# .rea-boot.mk at the workspace root sets the make variable REA_BOOT, the command of the boot
# harness on this machine: ia invent writes the file when it scaffolds the workspace and writes
# it again when it meets it, and the Makefile includes it. Pass REA_BOOT=<command> to make to
# give another command. Frame, trace, guest test, dialog, image and sweep files require that
# command, as does DEBUG=1. Each uses the boot test name, with kernel for the real kernel.
# If REA_BOOT is unavailable, the test fails instead of booting without its checks or guest image.
# A failed harness run keeps its report, serial output, available QEMU log and failed frames under
# build/failed_<name>/. The next non-debug harness run clears that directory. Sweeps keep evidence
# in separate variant directories.
#
# DEBUG=1 counts only as a make argument (never from the environment), like TEST. It sends the
# boot test through the harness with the CPU interrupt log. The run keeps the folder
# build/debug_<name>/ with kernel.elf, the image that was booted, and after a failure also
# qemu.log and the pictures of the frames that failed. Look up an EIP with objdump -d on its
# kernel.elf.
#
# tools/<name>.c (tools/kernel.c for the real kernel) is the host program of boot test <name>: one
# C file with its own main. It may include the headers of src/, but it is compiled alone: no
# src/*.c is linked with it. make boot compiles it with the host flags (CFLAGS) into
# build/tools/<name> and runs it from the workspace root, with no argument and no input, after the
# kernel is built and before QEMU starts, within BOOT_TIMEOUT. A tool writes only under build/ and
# names what it writes after its test (build/<name>.img); the .qemu file of the test names that
# path. A tool that does not compile or link, or that ends with a status other than 0, fails the
# boot test after its own output; a tool that works prints nothing.
`;
