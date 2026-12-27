# Windows native controls

IA can package one Windows x64 Node-API 8 addon. The [source installer](../../docs/installation.md) builds it locally alongside the REA addon on Windows x64. A prepared npm archive can ship the built addon. Ghidra and a full JDK remain bring-your-own prerequisites.
The addon uses Windows 10+ APIs and admits fixed local NTFS/ReFS volumes only.

The package owns the artifact path. The loader checks the package version,
ABI, Node-API compatibility, PE architecture, and SHA-256 before loading it.
There is no environment override for loading an arbitrary native module.

## Windows source build

The installer uses a local MinGW-w64 compiler or downloads a verified, temporary WinLibs toolchain. It builds from both source trees, validates the artifacts and loads both modules before release activation. The modules need a local NTFS or ReFS drive and native Windows security checks. The build helper is [build-source-windows.mjs](../../scripts/build-source-windows.mjs).

## Linux release build

The artifact lane requires Linux, MinGW-w64 `x86_64-w64-mingw32-g++`,
`x86_64-w64-mingw32-dlltool`, and `tar`. It never installs these commands.
Node-API headers are reused from the build cache or downloaded from the
pinned official Node release with its published SHA-256 checked.

```sh
npm run build
npm run build:windows-native
npm run verify:windows-native:artifact
npm pack
```

`build/` is ignored by Git. The npm file inventory includes only the addon and
its manifest. A local package built without this step cannot run Windows subprocesses.
