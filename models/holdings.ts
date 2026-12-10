import mongoose, { Schema, models } from "mongoose";

const holdingSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "User",
    },
    enterpriseIds: {
      type: [Schema.Types.ObjectId],
      ref: "Client",
      required: true,
      default: []
    },
  },
  { timestamps: true }
);

const Holding = models.Holding || mongoose.model("Holding", holdingSchema);
export default Holding;