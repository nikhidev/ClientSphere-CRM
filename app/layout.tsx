import type { Metadata } from "next";
import "./styles.css";
export const metadata:Metadata={title:"ClientSphere CRM",description:"Sales pipeline and customer relationships."};
export default function Layout({children}:{children:React.ReactNode}){return <html lang="en"><body>{children}</body></html>;}
