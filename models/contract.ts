import mongoose, { Schema, models } from "mongoose";

const contractSchema = new Schema(
  {
    clientId: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    identifier: {
      type: Number,
      required: true,
    },
    vendorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    providerEnterpriseId: {
      type: Schema.Types.ObjectId,
      ref: "Client",
      default: null,
    },
    title: {
      type: String,
      required: true,
    },
    contractType: {
      type: String,
      enum: ["SERVICIO", "ARRIENDO", "VENTA"],
      default: null,
    },
    purchaseOrderUrl: {
      type: String,
      default: null,
    },
    purchaseOrderName: {
      type: String,
      default: null,
    },
    dispatchGuideUrl: {
      type: String,
      default: null,
    },
    dispatchGuideName: {
      type: String,
      default: null,
    },
    status: {
      type: Number,
      required: true,
    },
    currency: {
      type: String,
      required: true,
    },
    netAmount: {
      type: Number,
      required: true,
    },
    equipmentDetailsManaged: {
      type: Boolean,
      default: false,
    },
    termsOfPayment: {
      type: String,
      required: true,
    },
    creatorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    createdAt: {
      type: Date,
      required: true,
    }
  },
  { timestamps: true }
);

const Contract = models.Contract || mongoose.model("Contract", contractSchema);
export default Contract;