import base from "./playwright.config"
import { defineConfig } from "@playwright/test"

export default defineConfig({ ...base, reporter: [["line"]], use: { ...base.use, video: "off" } })
