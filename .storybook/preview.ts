import type { Preview } from "@storybook/react";
import "../src/app/globals.css";
import "../src/app/admin/ui/admin-controls.css";

const preview: Preview = {
  parameters: { controls: { expanded: true }, a11y: { element: "#storybook-root" } },
};

export default preview;
