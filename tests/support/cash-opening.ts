import type {Page} from "@playwright/test";
/** Existing checkout scenarios choose not to use the new optional cash
 * management feature. Dedicated #319 tests instead exercise both choices. */
export async function skipOptionalCashOpening(page:Page) {
  await page.addLocatorHandler(page.getByRole("dialog",{name:"本日の営業開始",exact:true}),async(dialog)=>{
    await dialog.getByRole("button",{name:"今回は使わない",exact:true}).click();
  });
}
