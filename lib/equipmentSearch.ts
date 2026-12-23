type SearchableEquipment = { brand: string; model: string; serialNumber: string };

const normalize = (value: string) =>
    value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es");

export function matchesEquipment(item: SearchableEquipment, query: string): boolean {
    const text = normalize(`${item.brand} ${item.model} ${item.serialNumber}`);
    return normalize(query).trim().split(/\s+/).every((term) => text.includes(term));
}
