import mongoose, { Schema, models } from "mongoose";

const contractDetailSchema = new Schema({
  contractId: { type: Schema.Types.ObjectId, ref: "Contract", required: true, index: true },
  equipmentId: { type: Schema.Types.ObjectId, ref: "Equipment", required: true },
  service: { type: String, required: true, trim: true },
  price: { type: Number, required: true, min: 0 },
}, { timestamps: true });

export default models.ContractDetail || mongoose.model("ContractDetail", contractDetailSchema);
