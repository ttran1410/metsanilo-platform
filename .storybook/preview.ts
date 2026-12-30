import type { Preview } from "@storybook/react";
import "../src/app/globals.css";
import "../src/app/admin/ui/admin-controls.css";
import { setShopLocation } from "../src/app/admin/shared/shop-location";

// Stories have no page frame, which sets this from the database.
setShopLocation({ country: "FI", usualCity: "Pori", timezone: "Europe/Helsinki" });

const preview: Preview = {
  parameters: { controls: { expanded: true }, a11y: { element: "#storybook-root" } },
};

export default preview;
