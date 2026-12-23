import mongoose, { Schema, models } from "mongoose";

const equipmentSchema = new Schema({
  brand: { type: String, default: "", trim: true },
  model: { type: String, default: "", trim: true },
  serialNumber: { type: String, default: "", trim: true },
  status: { type: String, required: true, trim: true },
  manufacturedAt: { type: Date, default: null },
  lastCertifiedAt: { type: Date, default: null },
  calibrationExpiresAt: { type: Date, default: null },
  certificateUrl: { type: String, default: "" },
  certificateName: { type: String, default: "" },
  certificateReference: { type: String, default: "" },
  certificateIndicator: { type: String, enum: ["", "SIN_CALIBRACION", "NO_APLICA"], default: "" },
  calibrationIndicator: { type: String, enum: ["", "SIN_CALIBRACION", "NO_APLICA"], default: "" },
  expiryIndicator: { type: String, enum: ["", "SIN_CALIBRACION", "NO_APLICA"], default: "" },
  location: { type: String, default: "" },
  worksite: { type: String, default: "" },
  rentedAt: { type: Date, default: null },
  renterId: { type: Schema.Types.ObjectId, ref: "Client", default: null },
  rentedWithoutClient: { type: Boolean, default: false },
  price: { type: Number, min: 0, default: null },
  priceWithVat: { type: Number, min: 0, default: null },
  subleased: { type: Boolean, default: null },
  subleaseIndicator: { type: String, enum: ["", "NO_APLICA"], default: "" },
  ownerIds: {
    type: [{ type: Schema.Types.ObjectId, ref: "Client" }],
    required: true,
    validate: [(ids: mongoose.Types.ObjectId[]) => ids.length > 0, "Debe tener al menos una empresa dueña."],
  },
}, { timestamps: true });

// Recompila el modelo si quedó en caché con un esquema antiguo (hot reload en desarrollo).
if (models.Equipment && models.Equipment.schema.path("serialNumber")?.isRequired) {
  mongoose.deleteModel("Equipment");
}

export default models.Equipment || mongoose.model("Equipment", equipmentSchema);
