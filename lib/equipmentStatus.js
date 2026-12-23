export function equipmentToday() {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date());
    return ["year", "month", "day"].map((type) => parts.find((part) => part.type === type).value).join("-");
}

export function effectiveEquipmentStatus(equipment, today = equipmentToday()) {
    const { status, calibrationExpiresAt, renterId, expiryIndicator, rentedWithoutClient } = equipment;
    const rented = Boolean(renterId || rentedWithoutClient);
    if (expiryIndicator) return status === "VENCIDO" ? (rented ? "ARRENDADO" : "DISPONIBLE") : status;
    if (!["ARRENDADO", "DISPONIBLE", "VENCIDO"].includes(status) || !calibrationExpiresAt) return status;
    const expiry = new Date(calibrationExpiresAt).toISOString().slice(0, 10);
    if (expiry < today) return "VENCIDO";
    return status === "VENCIDO" ? (rented ? "ARRENDADO" : "DISPONIBLE") : status;
}
