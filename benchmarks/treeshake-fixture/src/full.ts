// Entry B — the CONTROL, and it is not optional.
//
// It imports the root entry and touches the commune surface, so the sentinels
// MUST be present in its bundle. Without this, a build that emitted two empty
// files would satisfy entry A's "sentinels absent" assertion perfectly, and the
// proof would prove nothing at all.
//
// It also calls `createDataset` and `formatName`, for the same reason one level
// up: the "customizability code is absent from the wilayas-only bundles"
// assertions are satisfied by a build in which `src/dataset.ts` was deleted, so
// something has to demand that their sentinel strings exist somewhere. This
// entry is that somewhere.
import {
  createDataset,
  formatName,
  getCommune,
  getWilayas,
  search,
} from "algeria-wilayas-communes";

const dz = createDataset({ lang: "ar", include: ["commune"], threshold: 0.7 });

document.body.textContent = [
  String(getWilayas().length),
  getCommune("19-ain-azel-ain-lahdjar")?.name.fr ?? "?",
  String(search("ain").length),
  formatName(dz.getWilaya(19)!),
  String(dz.search("setif").length),
].join(" ");
