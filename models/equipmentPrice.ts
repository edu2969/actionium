import mongoose, { Schema, models } from "mongoose";

const equipmentPriceSchema = new Schema({
  enterpriseId: { type: Schema.Types.ObjectId, ref: "Client", required: true },
  equipmentId: { type: Schema.Types.ObjectId, ref: "Equipment", required: true },
  service: { type: String, required: true, trim: true },
  currency: { type: String, required: true },
  price: { type: Number, required: true, min: 0 },
}, { timestamps: true });

equipmentPriceSchema.index({ enterpriseId: 1, equipmentId: 1, service: 1, currency: 1 }, { unique: true });
export default models.EquipmentPrice || mongoose.model("EquipmentPrice", equipmentPriceSchema);
