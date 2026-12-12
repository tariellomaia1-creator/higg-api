/** The app's name. The public demo (DEMO_MODE=1 when the site is built or
    run) calls itself "Autopost Daily"; the real site keeps "BeHero Daily". */
export const IS_DEMO_BUILD = process.env.DEMO_MODE?.trim() === "1"
export const APP_NAME = IS_DEMO_BUILD ? "Autopost Daily" : "BeHero Daily"
