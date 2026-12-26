import { BOOT_HARNESS_SIDE_INPUTS } from "../domain/invention/inventionBootTestCommand.js";
import { BOOT_HARNESS_FILE } from "./InventionBootHarnessFile.js";

/** Discover side files before the kernel and host tool run. A present entry must be usable. */
export const KERNEL_HARNESS_INPUTS = [
  `\tharness_reason="$(if $(BOOT_FRAMES),a frame file,$(if $(BOOT_DEBUG),DEBUG=1))";`,
  ...BOOT_HARNESS_SIDE_INPUTS.flatMap(({ suffix, label }) => [
    `\tboot_${suffix}=; f="tests/boot_$(BOOT_NAME).${suffix}";`,
    `\tif [ -e "$$f" ] || [ -L "$$f" ]; then \\
\t\tif [ ! -f "$$f" ] || [ ! -r "$$f" ]; then \\
\t\t\techo "FAIL boot $(BOOT_NAME): $$f must be a readable regular file" >&2; exit 1; \\
\t\tfi; \\
\t\tboot_${suffix}=$$f; [ -n "$$harness_reason" ] || harness_reason="${label}"; \\
\tfi;`,
  ]),
  `\tif [ -n "$$harness_reason" ] && [ -z "$(if $(REA_BOOT),yes)" ]; then \\
\t\techo "FAIL boot $(BOOT_NAME): $$harness_reason needs the boot harness and REA_BOOT is empty: ia invent writes .rea-boot.mk, or pass REA_BOOT=<command> to make" >&2; \\
\t\texit 1; \\
\tfi;`,
].join(" \\\n");

const SIDE_FLAGS = BOOT_HARNESS_SIDE_INPUTS.map(({ suffix, flag }) => {
  const compiler = suffix === "image" ? ' --image-cc "$(firstword $(CC))"' : "";
  return `\t\tif [ -n "$$boot_${suffix}" ]; then set -- "$$@" --${flag} "$$boot_${suffix}"${compiler}; fi;`;
}).join(" \\\n");

/** Invoke the harness once using the discovered files. Its verdict ends the recipe. */
export const KERNEL_HARNESS_STEP = `\tif [ -n "$$harness_reason" ]; then \\
\t\tcase "$(BOOT_NAME)" in \\
\t\t\t''|*[!A-Za-z0-9_]*) echo "FAIL boot $(BOOT_NAME): the boot harness needs a name with letters, digits and underscores" >&2; exit 1;; \\
\t\tesac; \\
\t\tcase "$(BOOT_TIMEOUT)" in \\
\t\t\t''|*[!0-9]*) \\
\t\t\t\techo "FAIL boot $(BOOT_NAME): BOOT_TIMEOUT must be whole seconds for the boot harness" >&2; \\
\t\t\t\texit 1;; \\
\t\tesac; \\
\t\twork_dir=$$run; keep_dir="build/failed_$(BOOT_NAME)"; \\
\t\tif [ -n "$(if $(BOOT_DEBUG),yes)" ]; then \\
\t\t\twork_dir="build/debug_$(BOOT_NAME)"; keep_dir=$$work_dir; \\
\t\t\trm -rf "$$work_dir"; mkdir -p "$$work_dir"; \\
\t\t\tcp "$$run/kernel.elf" "$$work_dir/kernel.elf"; \\
\t\telse \\
\t\t\trm -rf "$$keep_dir"; \\
\t\tfi; \\
\t\tset -- --kernel "$$run/kernel.elf" --qemu "$(firstword $(QEMU))" --name "$(BOOT_NAME)" --expect "$(EXPECT)" --timeout-ms $$(( $(BOOT_TIMEOUT) * 1000 )); \\
\t\tset -- "$$@" --work-dir "$$work_dir" --keep-dir "$$keep_dir"; \\
\t\tif [ -f "$(BOOT_ARGS)" ]; then set -- "$$@" --args-file "$(BOOT_ARGS)"; fi; \\
\t\tfor f in tests/boot_$(BOOT_NAME).frame tests/boot_$(BOOT_NAME).*.frame; do \\
\t\t\t[ -e "$$f" ] || [ -L "$$f" ] || continue; \\
\t\t\tif [ "$$f" = "tests/boot_$(BOOT_NAME).frame" ]; then n=$(BOOT_NAME); else n=$$(printf '%s\\n' "$$f" | cut -d. -f2); fi; \\
\t\t\tset -- "$$@" --frame "$$n=$$f"; \\
\t\tdone; \\
${SIDE_FLAGS} \\
\t\tif [ -n "$(if $(BOOT_DEBUG),yes)" ]; then set -- "$$@" --debug-log; fi; \\
\t\tharness=0; REA_LOG_LEVEL=silent $(REA_BOOT) "$$@" >$$run/harness.out 2>&1 || harness=$$?; \\
\t\tif [ $$harness -eq 0 ]; then exit 0; fi; \\
\t\tif [ -n "$(if $(BOOT_DEBUG),yes)" ]; then echo "debug files kept in build/debug_$(BOOT_NAME) (kernel.elf, qemu.log, pictures of failed frames)" >&2; fi; \\
\t\tcat $$run/harness.out >&2; \\
\t\tlast=$$(tail -n 1 "$$run/harness.out"); \\
\t\tcase "$$last" in \\
\t\t\t'FAIL boot '*) ;; \\
\t\t\t'sweep failed: '*) printf '%s\\n' "FAIL boot $(BOOT_NAME): $$last" >&2 ;; \\
\t\t\t*) printf '%s\\n' "FAIL boot $(BOOT_NAME): the boot harness gave no verdict (exit status $$harness): check REA_BOOT in .rea-boot.mk" >&2 ;; \\
\t\tesac; \\
\t\texit 1; \\
\tfi;`;

/** REA_BOOT stays at a line start for the kernel runner's Makefile detection. */
export const KERNEL_HARNESS_RULES = `
# .rea-boot.mk is written by ia invent: it sets REA_BOOT, the command of the boot harness on this machine.
-include ${BOOT_HARNESS_FILE}
REA_BOOT ?=
BOOT_FRAMES := $(wildcard tests/boot_$(BOOT_NAME).frame tests/boot_$(BOOT_NAME).*.frame)
BOOT_DEBUG := $(strip $(if $(filter command file override,$(firstword $(origin DEBUG))),$(DEBUG)))
`;
