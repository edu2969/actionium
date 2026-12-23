import mongoose, { Schema, models } from "mongoose";

const clientEquipmentPriceSchema = new Schema({
  enterpriseId: { type: Schema.Types.ObjectId, ref: "Client", required: true },
  clientId: { type: Schema.Types.ObjectId, ref: "Client", required: true },
  equipmentId: { type: Schema.Types.ObjectId, ref: "Equipment", required: true },
  contractId: { type: Schema.Types.ObjectId, ref: "Contract", required: true },
  detailId: { type: Schema.Types.ObjectId, ref: "ContractDetail", required: true },
  service: { type: String, required: true },
  currency: { type: String, required: true },
  price: { type: Number, required: true, min: 0 },
}, { timestamps: true });

clientEquipmentPriceSchema.index({ enterpriseId: 1, clientId: 1, equipmentId: 1, service: 1, currency: 1, createdAt: -1 });
export default models.ClientEquipmentPrice || mongoose.model("ClientEquipmentPrice", clientEquipmentPriceSchema);
