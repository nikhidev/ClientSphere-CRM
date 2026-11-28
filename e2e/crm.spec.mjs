import {test,expect} from "@playwright/test";

async function login(page,role){
 await page.goto("/");
 await page.getByLabel("Email address").fill(role+"@clientsphere.test");
 await page.getByLabel("Password").fill(process.env.DEMO_PASSWORD);
 await page.getByRole("button",{name:"Sign in",exact:true}).click();
 await expect(page.getByRole("heading",{name:"Sales pipeline"})).toBeVisible();
}
test("sales representative opens pipeline, opportunity, and import preview",async({page})=>{
 await login(page,"sales");
 await expect(page.getByLabel("Pipeline board")).toBeVisible();
 await expect(page.getByRole("button",{name:/Sable annual renewal/})).toBeVisible();
 if(process.env.CRM_CAPTURE==="true") await page.screenshot({path:"output/evidence/pipeline.png"});
 await page.getByRole("button",{name:/Sable annual renewal/}).click();
 await expect(page.getByRole("heading",{name:"Activity timeline"})).toBeVisible();
 await page.getByRole("button",{name:"Imports",exact:true}).click();
 await page.getByLabel("CSV content").fill("name,email,company,source\nTest,preview@example.test,Demo,event");
 await page.getByRole("button",{name:"Preview import"}).click();
 await expect(page.getByRole("region",{name:"Validation report"})).toContainText("1 eligible");
});
test("manager views forecast on mobile",async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await login(page,"manager");
 await page.getByRole("button",{name:"Forecast",exact:true}).click();
 await expect(page.getByRole("heading",{name:"Monthly forecast"})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
