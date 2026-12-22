import { Router } from "express";
import { ServiceArea } from "../models/ServiceArea.js";

export const areasRouter = Router();

areasRouter.get("/", async (_req, res) => {
  const areas = await ServiceArea.find({ active: true })
    .sort({ city: 1, name: 1 })
    .select("name city description active")
    .lean();

  res.status(200).json({
    areas: areas.map((area) => ({
      id: area._id.toString(),
      name: area.name,
      city: area.city,
      description: area.description,
      active: area.active,
    })),
  });
});
