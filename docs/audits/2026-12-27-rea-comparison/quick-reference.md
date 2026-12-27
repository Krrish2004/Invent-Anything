# REA and IA capability inventory

The table compares exact public names on the default servers. It excludes shell integrations and the conditional progressive catalog. The adjacent interactive report covers shared features, version differences, fields, scripts, setup, packaging and developer tools.

| Build         | MCP tools | Prompts | CLI commands |
| ------------- | --------: | ------: | -----------: |
| IA 23.0.0     |        25 |       9 |           39 |
| IA-npm 1.0.0  |        22 |       1 |           36 |
| REA 6.9.0     |       276 |       7 |          231 |
| REA-npm 7.2.0 |       288 |       6 |          231 |

## Shared with local REA

`adopt_invention`, `claim_invention_node`, `configure_invention`, `decide_invention_node`, `dispatch_invention`, `extend_invention_tree`, `gather_invention_knowledge`, `guided_workflows`, `harden_invention`, `inspect_invention`, `plan_invention`, `propose_invention_tree`, `publish_invention_to_catalog`, `record_invention_knowledge`, `repair_invention`, `reverify_invention`, `search_invention_catalog`, `start_invention`, `submit_invention_build`, `survey_invention_tests`, `tidy_invention_tree`, `verify_invention`

## IA-specific MCP tools

`tool_creator`, `torrent_download`, `torrent_find`

## REA prompts absent from IA

`audit_residual_unknowns`, `compare_application_versions`, `investigate_feature`, `prepare_bounded_process_capture`, `trace_crash`, `verify_reconstruction`

## REA MCP names absent from IA

These names span two REA builds. All 287 are present in REA npm 7.2.0. The additional conditional tool `discover_tools` appears only when the hot-cold profile is enabled. Tool families are from the published REA build.

### adb · 24

`capture_adb_screen`, `collect_adb_bugreport`, `inspect_adb_client`, `inspect_adb_device`, `inspect_adb_display`, `inspect_adb_package`, `inspect_adb_window`, `install_adb_package`, `list_adb_devices`, `list_adb_directory`, `list_adb_features`, `list_adb_packages`, `list_adb_processes`, `list_adb_services`, `pull_adb_file`, `pull_adb_package`, `push_adb_file`, `read_adb_logcat`, `read_adb_setting`, `resolve_adb_packages`, `start_adb_activity`, `start_adb_app`, `stop_adb_app`, `uninstall_adb_package`

### android · 6

`inspect_android_class`, `inspect_android_jni_bindings`, `inspect_android_method`, `inspect_android_package`, `search_android_classes`, `trace_android_references`

### apktool · 2

`decode_android_resources`, `inspect_apktool_client`

### application · 35

`act_on_build_computer`, `build_reconstruction_obligation_ledger`, `check_build_task`, `close_build_computer`, `compare_application_versions`, `compare_javascript_export_shapes`, `compare_source_to_bundle`, `compare_static_and_observed_endpoints`, `evaluate_reconstruction_coverage`, `export_build_environment`, `export_environment_bundle`, `export_web_scripts`, `inspect_analysis_settings`, `inspect_analysis_view`, `inspect_api_contract`, `inspect_evtx_archive`, `inspect_ntfs_journal`, `inspect_playwright_trace`, `mark_build_checkpoint`, `measure_build_task`, `project_android_application_graph`, `project_apple_application_graph`, `project_harmony_application_graph`, `read_guidance_section`, `record_build_consent`, `recover_javascript_sources`, `search_guidance`, `start_build_capture`, `start_build_computer`, `stop_build_capture`, `trace_application_feature`, `trace_javascript_semantics`, `trace_web_module_imports`, `trace_web_source_location`, `update_analysis_settings`

### artifact · 34

`audit_release_exposure`, `compare_wasm_interfaces`, `decode_interface_builder`, `decode_signal_recording`, `extract_artifact`, `inspect_apk_signature`, `inspect_artifact`, `inspect_asset_catalog`, `inspect_baml`, `inspect_deb_package`, `inspect_desktop_application`, `inspect_erlang_beam`, `inspect_evm_interface`, `inspect_go_binary`, `inspect_gpu_code_objects`, `inspect_il2cpp_metadata`, `inspect_keyed_archive`, `inspect_labview_artifact`, `inspect_maven_gradle_metadata`, `inspect_model_artifact`, `inspect_nuget_nupkg`, `inspect_oci_image_layout`, `inspect_packet_capture`, `inspect_packet_fields`, `inspect_python_pyc`, `inspect_python_wheel`, `inspect_rust_binary`, `inspect_signal_decoders`, `inspect_sqlite_database`, `inspect_v8_code_cache`, `inspect_vsix_package`, `inspect_wasm_artifact`, `inspect_yara_matches`, `trace_dylib_resolution`

### browser · 12

`analyze_web_bundle`, `capture_browser_scenario`, `capture_web_screenshot`, `compare_web_captures`, `compare_web_screenshots`, `discover_webmcp_tools`, `inspect_web_event_listeners`, `inspect_web_network_capture`, `inspect_web_page`, `list_browser_targets`, `observe_web_execution`, `observe_web_session`

### direct · 43

`address_name`, `address_to_file_offset`, `annotate_native_function`, `comment`, `current_address`, `current_document`, `current_procedure`, `define_native_data_types`, `goto_address`, `inline_comment`, `inspect_native_data_type`, `inspect_native_instruction`, `inspect_native_load_image`, `list_bookmarks`, `list_documents`, `list_names`, `list_procedures`, `list_segments`, `list_strings`, `next_address`, `prev_address`, `procedure_address`, `procedure_assembly`, `procedure_callees`, `procedure_callers`, `procedure_info`, `procedure_pseudo_code`, `procedure_references`, `read_bytes`, `read_function_instructions`, `resolve_containing_procedure`, `resolve_native_call_targets`, `search_bytes`, `search_instructions`, `search_procedures`, `search_strings`, `set_address_name`, `set_addresses_names`, `set_bookmark`, `set_comment`, `set_inline_comment`, `unset_bookmark`, `xrefs`

### electron · 6

`analyze_javascript_application`, `capture_electron_scenario`, `inspect_electron_fuses`, `inspect_electron_page`, `list_electron_targets`, `reconcile_javascript_runtime`

### enhanced · 16

`analyze_function`, `analyze_swift_types`, `batch_decompile`, `binary_overview`, `decompile_all`, `find_xrefs_to_name`, `get_call_graph`, `get_objc_classes`, `get_objc_protocols`, `inspect_native_api`, `inspect_native_dispatch_metadata`, `inspect_procedure_hardware_instructions`, `trace_call_path`, `trace_feature`, `trace_native_ui_action`, `trace_native_values`

### firmware · 2

`extract_firmware`, `inspect_firmware_regions`

### flutter · 2

`identify_flutter_build`, `inspect_dart_aot`

### frida · 9

`close_frida_session`, `frida_session_status`, `instrument_with_frida`, `list_frida_devices`, `list_frida_processes`, `load_frida_script`, `resume_frida_session`, `start_frida_session`, `unload_frida_script`

### javascript-runtime · 2

`list_javascript_runtime_targets`, `observe_javascript_runtime`

### jeb · 4

`decompile_jeb_item`, `inspect_jeb_client`, `list_jeb_units`, `open_jeb_project`

### managed · 9

`compare_managed_members`, `import_managed_reconstruction`, `inspect_managed_artifact`, `inspect_managed_members`, `inspect_managed_native_boundaries`, `inventory_managed_features`, `project_managed_application_graph`, `recover_protobuf_descriptors`, `verify_managed_native_boundaries`

### native · 51

`capture_native_ui_scenario`, `close_gdb_session`, `close_rizin_debug_session`, `cutter_command`, `demangle_swift`, `execute_rizin_command`, `gdb_console`, `gdb_session_status`, `identify_native_toolchain`, `inspect_apple_ips`, `inspect_binary_hardening`, `inspect_binary_layout`, `inspect_byte_entropy`, `inspect_devicetree`, `inspect_dwarf_units`, `inspect_elf_debug_link`, `inspect_elf_dependencies`, `inspect_elf_notes`, `inspect_elf_unwind_ranges`, `inspect_esp_nvs`, `inspect_file_strings`, `inspect_firmware_architecture_candidates`, `inspect_firmware_mmio`, `inspect_firmware_vector_table`, `inspect_kernel_build_config`, `inspect_kernel_module`, `inspect_macho`, `inspect_macho_function_starts`, `inspect_native_exports`, `inspect_native_initializers`, `inspect_pe_certificates`, `inspect_pe_imports`, `inspect_pe_load_config`, `inspect_pe_overlay`, `inspect_pe_resources`, `inspect_pe_unwind_ranges`, `inspect_plist`, `inspect_recorded_crash`, `inspect_signature`, `inspect_uniffi_library`, `inspect_windows_shortcut`, `inspect_with_objdump`, `list_architectures`, `list_cutter_sessions`, `observe_native_calls`, `observe_native_ui`, `rizin_debug_command`, `rizin_debug_session_status`, `sample_windows_process`, `start_gdb_session`, `start_rizin_debug_session`

### pcap · 2

`inspect_pcap_capture`, `inspect_pcap_client`

### session · 25

`binary_session`, `build_call_path`, `capture_process_scenario`, `close_binary`, `cluster_artifacts`, `compare_artifacts`, `compare_bundles`, `compare_functions`, `compare_process_captures`, `correlate_static_and_runtime`, `export_evidence_bundle`, `find_changed_behavior`, `get_evidence_bundle`, `get_navigation_context`, `import_evidence_bundle`, `inspect_address_context`, `list_unknowns`, `match_native_functions`, `open_binary`, `open_bundle_resources`, `record_unknown`, `reset_investigation`, `update_unknown`, `verify_reconstruction`, `verify_unknown_resolution`

### uefi · 3

`extract_uefi_firmware`, `inspect_uefi_firmware`, `inspect_uefi_nvram`

## REA CLI names absent from IA · 230

`address-to-file-offset`, `analyze`, `analyze-javascript-application`, `analyze-web-bundle`, `annotate-native-function`, `audit-release-exposure`, `build-reconstruction-obligation-ledger`, `capabilities`, `capture-adb-screen`, `capture-browser-scenario`, `capture-desktop-application`, `capture-electron-scenario`, `capture-native-ui-scenario`, `capture-process`, `capture-web-screenshot`, `cluster-artifacts`, `collect-adb-bugreport`, `compare`, `compare-application-versions`, `compare-artifacts`, `compare-javascript-export-shapes`, `compare-managed-members`, `compare-process-captures`, `compare-source-to-bundle`, `compare-static-and-observed-endpoints`, `compare-wasm-interfaces`, `compare-web-captures`, `compare-web-screenshots`, `config`, `cutter-command`, `debug-with-gdb`, `debug-with-rizin`, `decode-android-resources`, `decode-interface-builder`, `decode-signal-recording`, `decompile`, `decompile-all`, `decompile-jeb-item`, `define-native-data-types`, `demangle-swift`, `describe-desktop-application-task`, `discover-webmcp-tools`, `doctor`, `environment-build`, `environment-compare`, `environment-export`, `environment-serve`, `evaluate-reconstruction-coverage`, `evidence-export`, `evidence-import`, `execute-rizin-command`, `export-desktop-application`, `export-web-scripts`, `extract-artifact`, `extract-firmware`, `extract-uefi-firmware`, `function`, `guidance`, `identify-flutter-build`, `identify-native-toolchain`, `import-managed-reconstruction`, `import-reference-source`, `inspect`, `inspect-adb-client`, `inspect-adb-device`, `inspect-adb-display`, `inspect-adb-package`, `inspect-adb-window`, `inspect-analysis-view`, `inspect-android-class`, `inspect-android-jni-bindings`, `inspect-android-method`, `inspect-android-package`, `inspect-api-contract`, `inspect-apk-signature`, `inspect-apktool-client`, `inspect-apple-ips`, `inspect-artifact`, `inspect-asset-catalog`, `inspect-baml`, `inspect-binary-hardening`, `inspect-binary-layout`, `inspect-byte-entropy`, `inspect-dart-aot`, `inspect-deb-package`, `inspect-desktop-application`, `inspect-desktop-application-state`, `inspect-devicetree`, `inspect-dwarf-units`, `inspect-electron-fuses`, `inspect-electron-page`, `inspect-elf-debug-link`, `inspect-elf-dependencies`, `inspect-elf-notes`, `inspect-elf-unwind-ranges`, `inspect-erlang-beam`, `inspect-esp-nvs`, `inspect-evidence-bundle`, `inspect-evm-interface`, `inspect-evtx-archive`, `inspect-file-strings`, `inspect-firmware-architecture-candidates`, `inspect-firmware-mmio`, `inspect-firmware-regions`, `inspect-firmware-vector-table`, `inspect-go-binary`, `inspect-gpu-code-objects`, `inspect-il2cpp-metadata`, `inspect-jeb-client`, `inspect-kernel-build-config`, `inspect-kernel-module`, `inspect-keyed-archive`, `inspect-labview-artifact`, `inspect-macho`, `inspect-macho-function-starts`, `inspect-managed-artifact`, `inspect-managed-members`, `inspect-managed-native-boundaries`, `inspect-maven-gradle-metadata`, `inspect-model-artifact`, `inspect-native-api`, `inspect-native-data-type`, `inspect-native-dispatch-metadata`, `inspect-native-exports`, `inspect-native-initializers`, `inspect-native-instruction`, `inspect-native-load-image`, `inspect-ntfs-journal`, `inspect-nuget-nupkg`, `inspect-oci-image-layout`, `inspect-packet-capture`, `inspect-packet-fields`, `inspect-pcap-capture`, `inspect-pcap-client`, `inspect-pe-certificates`, `inspect-pe-imports`, `inspect-pe-load-config`, `inspect-pe-overlay`, `inspect-pe-resources`, `inspect-pe-unwind-ranges`, `inspect-playwright-trace`, `inspect-plist`, `inspect-procedure-hardware-instructions`, `inspect-python-pyc`, `inspect-python-wheel`, `inspect-recorded-crash`, `inspect-rust-binary`, `inspect-signal-decoders`, `inspect-signature`, `inspect-sqlite-database`, `inspect-uefi-firmware`, `inspect-uefi-nvram`, `inspect-uniffi-library`, `inspect-v8-code-cache`, `inspect-vsix-package`, `inspect-wasm-artifact`, `inspect-web-event-listeners`, `inspect-web-network-capture`, `inspect-web-page`, `inspect-windows-shortcut`, `inspect-with-objdump`, `inspect-yara-matches`, `install-adb-package`, `instructions`, `instrument-with-frida`, `inventory-managed-features`, `list-adb-devices`, `list-adb-directory`, `list-adb-features`, `list-adb-packages`, `list-adb-processes`, `list-adb-services`, `list-architectures`, `list-browser-targets`, `list-cutter-sessions`, `list-electron-targets`, `list-frida-devices`, `list-frida-processes`, `list-javascript-runtime-targets`, `list-jeb-units`, `list-objdump-architectures`, `list-procedures`, `match-native-functions`, `observe-javascript-runtime`, `observe-native-calls`, `observe-native-ui`, `observe-web-execution`, `observe-web-session`, `open-jeb-project`, `procedure-references`, `project-android-application-graph`, `project-apple-application-graph`, `project-harmony-application-graph`, `project-managed-application-graph`, `providers`, `pull-adb-file`, `pull-adb-package`, `push-adb-file`, `read-adb-logcat`, `read-adb-setting`, `read-bytes`, `reconcile-javascript-runtime`, `recover-javascript-sources`, `recover-protobuf-descriptors`, `resolve-adb-packages`, `resolve-native-call-targets`, `sample-windows-process`, `search`, `search-android-classes`, `search-bytes`, `search-instructions`, `setup`, `start-adb-activity`, `start-adb-app`, `stop-adb-app`, `trace`, `trace-android-references`, `trace-application-feature`, `trace-dylib-resolution`, `trace-javascript-semantics`, `trace-native-ui-action`, `trace-native-values`, `trace-web-module-imports`, `trace-web-source-location`, `uninstall`, `uninstall-adb-package`, `update`, `validate-browser-scenario`, `verify-managed-native-boundaries`, `xrefs`

## REA client definitions beyond IA’s two source installer targets · 38

`claude_desktop`, `cursor`, `codebuddy`, `cline`, `gemini_cli`, `windsurf`, `devin`, `opencode`, `antigravity`, `copilot_cli`, `commandcode`, `qwen_code`, `kimi`, `vscode`, `trae`, `workbuddy`, `lm_studio`, `grok_build`, `omp`, `pi`, `hermes`, `qoder`, `droid`, `zcode`, `dsh`, `freebuff`, `kiro`, `mastracode`, `zed`, `amp`, `mcporter`, `fx`, `junie`, `goose`, `kilo`, `muse`, `vibe`, `grok_bot`

Definitions include manual and platform-specific routes. A missing name is not a recommendation to port the feature. See [the feature map](feature-map.csv) for possible IA equivalents.
