export function normalizeEquipmentSerial(value) {
    const serial = value.trim();
    const marker = serial.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (/^[-–—\s]+$/.test(serial) || ["SN", "SC", "NA"].includes(marker)) return "";
    return serial;
}
