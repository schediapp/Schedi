import type { Screen, UiState } from "./flow";
import { lensText, listLabels } from "./flow";

type Bridge = {
  createStartUpPageContainer: (page: object) => Promise<number>;
  rebuildPageContainer: (page: object) => Promise<boolean>;
  onEvenHubEvent: (cb: (event: unknown) => void) => () => void;
  setLocalStorage: (key: string, value: string) => Promise<boolean>;
  getLocalStorage: (key: string) => Promise<string>;
  shutDownPageContainer: (exitMode?: number) => Promise<boolean>;
  audioControl: (isOpen: boolean, source?: string) => Promise<boolean>;
};

type Sdk = {
  waitForEvenAppBridge: () => Promise<Bridge>;
  CreateStartUpPageContainer: new (value: object) => object;
  RebuildPageContainer: new (value: object) => object;
  TextContainerProperty: new (value: object) => object;
  ListContainerProperty: new (value: object) => object;
  ListItemContainerProperty: new (value: object) => object;
  MenuContainerProperty: new (value: object) => object;
  MenuItemProperty: new (value: object) => object;
  OsEventTypeList: { CLICK_EVENT: number; DOUBLE_CLICK_EVENT: number };
};

const TOKEN_KEY = "schediGlassesToken";

function textPage(sdk: Sdk, content: string, menu: boolean) {
  const text = new sdk.TextContainerProperty({
    xPosition: 0,
    yPosition: 0,
    width: 576,
    height: 288,
    borderWidth: 0,
    paddingLength: 8,
    containerID: 1,
    containerName: "main",
    content: content.slice(0, 900),
    isEventCapture: 1,
  });
  const page: { containerTotalNum: number; textObject: object[]; menuObject?: object } = {
    containerTotalNum: 1,
    textObject: [text],
  };
  if (menu) {
    page.menuObject = new sdk.MenuContainerProperty({
      menuItems: [
        new sdk.MenuItemProperty({ itemName: "Accept", itemID: 1 }),
        new sdk.MenuItemProperty({ itemName: "Deny", itemID: 2 }),
        new sdk.MenuItemProperty({ itemName: "Back", itemID: 3 }),
      ],
    });
  }
  return page;
}

function listPage(sdk: Sdk, state: UiState) {
  const labels = listLabels(state);
  const header = new sdk.TextContainerProperty({
    xPosition: 8,
    yPosition: 4,
    width: 560,
    height: 36,
    borderWidth: 0,
    paddingLength: 2,
    containerID: 1,
    containerName: "head",
    content: state.rows.length ? state.rows.length + " waiting. Tap to open" : "New booking. Tap to start",
    isEventCapture: 0,
  });
  const list = new sdk.ListContainerProperty({
    xPosition: 8,
    yPosition: 44,
    width: 560,
    height: 236,
    borderWidth: 0,
    paddingLength: 2,
    containerID: 2,
    containerName: "requests",
    isEventCapture: 1,
    itemContainer: new sdk.ListItemContainerProperty({
      itemCount: labels.length,
      itemWidth: 0,
      isItemSelectBorderEn: 1,
      itemName: labels,
    }),
  });
  return { containerTotalNum: 2, textObject: [header], listObject: [list] };
}

export function pageFor(sdk: Sdk, state: UiState) {
  if (state.screen === "list") return listPage(sdk, state);
  const menu = state.screen === "detail" || state.screen === "confirm";
  return textPage(sdk, lensText(state), menu);
}

let started = false;

export async function pushGlasses(sdk: Sdk, bridge: Bridge, state: UiState): Promise<void> {
  const page = pageFor(sdk, state);
  if (!started) {
    const code = await bridge.createStartUpPageContainer(new sdk.CreateStartUpPageContainer(page));
    if (code !== 0) {
      console.warn("createStartUpPageContainer", code);
      throw new Error("Glasses page failed (" + code + ")");
    }
    started = true;
    return;
  }
  const ok = await bridge.rebuildPageContainer(new sdk.RebuildPageContainer(page));
  if (!ok) {
    console.warn("rebuildPageContainer failed");
    throw new Error("Glasses page failed");
  }
}

export async function connectBridge(onEvent: (event: unknown) => void): Promise<{ sdk: Sdk; bridge: Bridge } | null> {
  const sdk = await import("@evenrealities/even_hub_sdk") as unknown as Sdk;
  const bridge = await Promise.race([
    sdk.waitForEvenAppBridge(),
    new Promise<null>((resolve) => { setTimeout(() => resolve(null), 8000); }),
  ]);
  if (!bridge) return null;
  bridge.onEvenHubEvent(onEvent);
  return { sdk, bridge };
}

export async function mirrorToken(bridge: Bridge, token: string): Promise<void> {
  await bridge.setLocalStorage(TOKEN_KEY, token);
}

export async function readMirroredToken(bridge: Bridge): Promise<string> {
  try { return (await bridge.getLocalStorage(TOKEN_KEY)) || ""; } catch { return ""; }
}

export function screenName(screen: Screen): string {
  return screen;
}
