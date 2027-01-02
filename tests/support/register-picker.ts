import {expect,type Page} from "@playwright/test";

// The just-opened register picker is distinct from the retained quick tiles.
// Wait for the actual front screen; then scroll and click its product row.
// A generic visible-text locator can initially bind to the outgoing quick
// card while the navigation preparation has not committed the picker.
export async function selectRegisterPickerProduct(page:Page,name:string){
  const picker=page.locator("section.search-focus-surface[data-back-retained-front]");
  await expect(picker.getByRole("heading",{name:"商品一覧",exact:true})).toBeVisible({timeout:25000});
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  const row=picker.getByRole("button").filter({has:page.getByText(name,{exact:true})});
  await expect(row).toHaveCount(1);
  await expect(row).toBeVisible();
  await row.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
  await expect(row).toBeInViewport();
  await row.click();
}
