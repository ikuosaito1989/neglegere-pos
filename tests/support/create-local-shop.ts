import {expect,type Page} from "@playwright/test";

/** Open the dedicated management screen and use the active form, never the
 * retained former screen's identically labelled input or add button. */
export async function createLocalShopThroughSettings(page:Page,name:string){
  const settled=()=>expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  const management=(heading:string)=>page.locator(".shop-management-screen:visible").filter({has:page.getByRole("heading",{name:heading,exact:true})});
  await page.locator(".shop-select").click();
  await page.getByRole("button",{name:"店舗管理",exact:true}).click();
  const rename=management("店舗名を変更");
  await expect(rename.getByRole("heading",{name:"店舗名を変更",exact:true})).toBeVisible();
  await settled();
  const openAdd=rename.getByRole("button",{name:"店舗を追加",exact:true});
  await openAdd.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
  await expect(openAdd).toBeInViewport();
  await openAdd.click();
  const add=management("店舗を追加");
  await expect(add.getByRole("heading",{name:"店舗を追加",exact:true})).toBeVisible();
  await settled();
  const form=add.locator("form:visible");
  await expect(form).toHaveCount(1);
  const input=form.getByLabel("店舗名",{exact:true});
  await input.fill(name);
  await expect(input).toHaveValue(name);
  const submit=form.getByRole("button",{name:"追加して切り替え",exact:true});
  await expect(submit).toBeEnabled();
  await submit.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
  await expect(submit).toBeInViewport();
  await Promise.all([page.waitForNavigation(),submit.click()]);
}
