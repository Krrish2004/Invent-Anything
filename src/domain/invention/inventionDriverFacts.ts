/** How a PC reaches PCI configuration space (configuration mechanism 1), as one Markdown bullet per fact. */
export const PCI_FACTS = `- Configuration mechanism 1 on a PC has two 32-bit I/O ports: CONFIG_ADDRESS at 0xCF8 and CONFIG_DATA at 0xCFC.
- To reach a register, write 0x80000000 | (bus << 16) | (device << 11) | (function << 8) | (offset & 0xFC) to 0xCF8 with outl, then read or write the 32-bit value at 0xCFC with inl or outl. Bus is 0 to 255, device 0 to 31, function 0 to 7.
- An 8-bit or 16-bit field is read from that value by shifting it right by 8 * (offset & 3) and masking it. After the same write to 0xCF8, it is written with outb at 0xCFC + (offset & 3) or with outw at 0xCFC + (offset & 2), so that the registers beside it are not written.
- When the command register is written as part of a 32-bit value, the upper 16 bits (the status register) must be 0, because a status bit that is written as 1 is cleared.
- A slot with no device reads the vendor id 0xFFFF. Functions 1 to 7 exist only when bit 7 of the header type of function 0 is set.
- The register offsets, command bits, capability list and base address register bits are named in pci_regs.h (PCI_VENDOR_ID, PCI_DEVICE_ID, PCI_COMMAND, PCI_COMMAND_MEMORY, PCI_COMMAND_MASTER, PCI_STATUS, PCI_STATUS_CAP_LIST, PCI_HEADER_TYPE, PCI_CAPABILITY_LIST, PCI_CAP_ID_VNDR, PCI_BASE_ADDRESS_0).
- Before using a device, set memory space and bus master in its command register.
- A memory base address register holds the address above its low four flag bits, and a 64-bit one (PCI_BASE_ADDRESS_MEM_TYPE_64) takes the next register as its high half; a kernel that runs in 32-bit mode can use it only when that high half is 0.`;

/** How a modern virtio device is found, started and talked to over PCI, as one Markdown bullet per fact. */
export const VIRTIO_PCI_FACTS = `- A virtio device has the PCI vendor id 0x1AF4. A modern device has the device id 0x1040 plus its virtio device type (the VIRTIO_ID_ names of virtio_ids.h); ids 0x1000 to 0x103F are transitional devices.
- The device describes itself with vendor-specific PCI capabilities (PCI_CAP_ID_VNDR), each a struct virtio_pci_cap of virtio_pci.h whose cfg_type names the structure (VIRTIO_PCI_CAP_COMMON_CFG, VIRTIO_PCI_CAP_NOTIFY_CFG, VIRTIO_PCI_CAP_ISR_CFG, VIRTIO_PCI_CAP_DEVICE_CFG) and whose bar, offset and length say where it is.
- Start a device in this order, through struct virtio_pci_common_cfg: write 0 to device_status; set VIRTIO_CONFIG_S_ACKNOWLEDGE, then VIRTIO_CONFIG_S_DRIVER (each status bit is added to those already set); read the device features (device_feature_select 0 and 1 give the low and the high 32 bits in device_feature); write the subset the driver accepts through guest_feature_select and guest_feature (it must include VIRTIO_F_VERSION_1, which is feature bit number 32); set VIRTIO_CONFIG_S_FEATURES_OK and read the status back to see that the bit stayed set; set up the queues; then set VIRTIO_CONFIG_S_DRIVER_OK. On a failure set VIRTIO_CONFIG_S_FAILED. The status names are in virtio_config.h.
- A queue: write its index to queue_select, read queue_size (0 means there is no such queue), write the physical addresses of the descriptor table, the available ring and the used ring to queue_desc, queue_avail and queue_used (each has a _lo and a _hi half), then write 1 to queue_enable.
- A split virtqueue is three arrays that the driver allocates (struct vring_desc, struct vring_avail and struct vring_used of virtio_ring.h). To send: fill a chain of descriptors, device-readable buffers first and device-writable ones (VRING_DESC_F_WRITE) after them, linked with VRING_DESC_F_NEXT; put the index of the first descriptor into the available ring at idx modulo the queue size; then add 1 to idx; then notify the device. The device answers by adding an element to the used ring with that first index and the number of bytes it wrote, and by adding 1 to the used idx.
- To notify: write the queue index as a 16-bit value at the offset queue_notify_off times notify_off_multiplier inside the notify structure (the multiplier is the field after the capability in struct virtio_pci_notify_cap).
- All fields are little-endian, as the CPU is.`;

/** What a virtio GPU needs to show a picture, as one Markdown bullet per fact. */
export const VIRTIO_GPU_FACTS = `- The device type is VIRTIO_ID_GPU, so the PCI device id is 0x1050. Queue 0 carries control commands and queue 1 cursor commands.
- Every command starts with struct virtio_gpu_ctrl_hdr of virtio_gpu.h and is sent as device-readable buffers plus one device-writable buffer for the response. Every response starts with the same header, whose type is a VIRTIO_GPU_RESP_OK_ or a VIRTIO_GPU_RESP_ERR_ value; the driver checks it.
- To show a picture: VIRTIO_GPU_CMD_GET_DISPLAY_INFO (the size of scanout 0), VIRTIO_GPU_CMD_RESOURCE_CREATE_2D (a resource id that is not 0, a format from enum virtio_gpu_formats, width and height), VIRTIO_GPU_CMD_RESOURCE_ATTACH_BACKING (the guest memory that holds the pixels, as struct virtio_gpu_mem_entry items after the request), VIRTIO_GPU_CMD_SET_SCANOUT (the resource on scanout 0), then after every change of the pixels VIRTIO_GPU_CMD_TRANSFER_TO_HOST_2D and VIRTIO_GPU_CMD_RESOURCE_FLUSH.
- A format name lists the bytes of one pixel in memory order (VIRTIO_GPU_FORMAT_B8G8R8X8_UNORM stores blue first).
- Every command number, format number and layout comes from the header.`;

/** The two ports of the first PC serial port that a polling driver needs, as one Markdown bullet per fact. */
export const SERIAL_FACTS = `- COM1 is at I/O port 0x3F8, and its line status register is at port 0x3FD.
- Bit 5 of that register means a byte may be written to 0x3F8, and bit 0 means a received byte waits to be read at 0x3F8.`;
