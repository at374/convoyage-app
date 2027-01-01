import { assertEquals } from "jsr:@std/assert@1";
for (const name of ["sncf-relais", "ojp-relais"]) {
 Deno.test(name + " rejects missing and mismatched credentials, preserves user checks", async () => {
  const originalServe = Deno.serve, originalFetch = globalThis.fetch;
  const keys = ["SUPABASE_SERVICE_ROLE_KEY","SUPABASE_URL","SUPABASE_ANON_KEY","SNCF_API_TOKEN","OJP_FARE_API_KEY"];
  const saved = keys.map(k=>Deno.env.get(k));
  let handler: (req: Request)=>Promise<Response>;
  let checks=0;
  try {
   Deno.env.set(keys[0],"test-service-secret"); Deno.env.set(keys[1],"https://example.invalid"); Deno.env.set(keys[2],"anon");
   Deno.env.delete(keys[3]); Deno.env.delete(keys[4]);
   Object.defineProperty(Deno,"serve",{configurable:true,writable:true,value:(h:typeof handler)=>{handler=h;}});
   globalThis.fetch=async ()=>{checks++;return new Response("false",{status:401});};
   await import("../supabase/functions/"+name+"/index.ts");
   const call=(authorization:string,apikey:string)=>handler(new Request("https://example.invalid",{method:"POST",headers:{authorization,apikey}}));
   assertEquals((await call("","anon")).status,401);
   assertEquals((await call("Bearer test-service-secret","wrong")).status,401);
   assertEquals((await call("Bearer wrong","test-service-secret")).status,401);
   assertEquals((await call("Bearer user-token","anon")).status,401);
   assertEquals(checks,3);
   assertEquals((await call("Bearer test-service-secret","test-service-secret")).status,503);
   assertEquals(checks,3);
  } finally {
   Object.defineProperty(Deno,"serve",{configurable:true,writable:true,value:originalServe});globalThis.fetch=originalFetch;
   keys.forEach((k,i)=>saved[i]===undefined?Deno.env.delete(k):Deno.env.set(k,saved[i]!));
  }
 });
}
