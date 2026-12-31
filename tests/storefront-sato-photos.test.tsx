// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { Photos } from "@/app/[locale]/_looks/sato/photos";

const photo = (id: string) => ({ id, url: `/${id}.jpg`, alt: "", isPrimary: false });

it("opens and closes the other photos with one button that says how many there are", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<Photos locale="fi" name="Mustikka" large={photo("a")} more={[photo("b"), photo("c")]} />));
  const button = document.querySelector("button")!;
  const images = () => [...document.querySelectorAll("img")].map((image) => image.alt);
  const others = () => document.getElementById(button.getAttribute("aria-controls")!)!;
  expect(button.textContent).toBe("Lisää kuvia (2), Mustikka");
  expect([button.getAttribute("aria-expanded"), others().hidden]).toEqual(["false", true]);
  expect(images()).toEqual(["Mustikka"]);

  await act(async () => button.click());
  expect(button.textContent).toBe("Piilota kuvat, Mustikka");
  expect([button.getAttribute("aria-expanded"), others().hidden]).toEqual(["true", false]);
  expect(images()).toEqual(["Mustikka", "Mustikka, kuva 2", "Mustikka, kuva 3"]);

  await act(async () => button.click());
  expect(images()).toEqual(["Mustikka"]);

  await act(async () => root.render(<Photos locale="fi" name="Mustikka" large={photo("a")} more={[]} />));
  expect(document.querySelector("button")).toBeNull();
  await act(async () => root.unmount());
});
