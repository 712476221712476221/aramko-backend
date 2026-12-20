import cors from "cors";
import express from "express";
import cookieParser from "cookie-parser";
import session from "express-session";
import logger from "morgan";
import MongoStore from "connect-mongo";
import { MongoClient } from "mongodb";
import env from "./environments";
import mountPaymentsEndpoints from "./handlers/payments";
import mountUserEndpoints from "./handlers/users";
import mountListingEndpoints from "./handlers/listings";

// We must import typedefs for ts-node-dev to pick them up when they change (even though tsc would supposedly
// have no problem here)
// https://stackoverflow.com/questions/65108033/property-user-does-not-exist-on-type-session-partialsessiondata#comment125163548_65381085
import "./types/session";
import mountNotificationEndpoints from "./handlers/notifications";

const dbName = env.mongo_db_name;
const mongoUri = env.mongo_uri || `mongodb://${env.mongo_host}/${dbName}`;
const mongoClientOptions = env.mongo_uri
  ? {
      autoSelectFamily: false,
      tls: true,
      serverSelectionTimeoutMS: 5000,
    }
  : {
      autoSelectFamily: false,
      tls: true,
      serverSelectionTimeoutMS: 5000,
      authSource: "admin",
      auth: {
        username: env.mongo_user,
        password: env.mongo_password,
      },
    };

//
// I. Initialize and set up the express app and various middlewares and packages:
//

const app: express.Application = express();

// Render is behind a reverse proxy; trust it for secure HTTPS cookies.
app.set("trust proxy", 1);

// Log requests to the console in a compact format:
app.use(logger("dev"));

// Enable response bodies to be sent as JSON:
app.use(express.json());

// Handle CORS:
app.use(
  cors({
    origin: [
      env.frontend_url,
      "https://aramko-marketplace.vercel.app"
    ],
    credentials: true,
  }),
);

// Handle cookies 🍪
app.use(cookieParser());

// Use sessions:
app.use(
  session({
    secret: env.session_secret,
    resave: false,
    saveUninitialized: false,
    proxy: true,
    cookie: {
      httpOnly: true,
      secure: true,
      sameSite: "none",
      maxAge: 7 * 24 * 60 * 60 * 1000,
    },
    store: MongoStore.create({
      mongoUrl: mongoUri,
      mongoOptions: mongoClientOptions,
      dbName: dbName,
      collectionName: "user_sessions",
    }),
  }) as unknown as express.RequestHandler,
);

//
// II. Mount app endpoints:
//

// Payments endpoint under /payments:
const paymentsRouter = express.Router();
mountPaymentsEndpoints(paymentsRouter);
app.use("/payments", paymentsRouter);

// User endpoints (e.g signin, signout) under /user:
const userRouter = express.Router();
mountUserEndpoints(userRouter);
app.use("/user", userRouter);

// Notification endpoints under /notifications:
const notificationRouter = express.Router();
mountNotificationEndpoints(notificationRouter);
app.use("/notifications", notificationRouter);

const listingRouter = express.Router();
mountListingEndpoints(listingRouter);
app.use("/listings", listingRouter);

// Hello World page to check everything works:
app.get("/health", (_, res) => {
  res.status(200).json({ ok: true, time: new Date().toISOString() });
});

app.get("/", async (_, res) => {
  res.status(200).send({ message: "Hello, World!" });
});

app.get("/debug/collections", async (req, res) => {
  if (req.headers["x-debug"] !== "aramko-debug") return res.status(404).json({ error: "not_found" });
  try {
    const client = await MongoClient.connect(mongoUri, mongoClientOptions);
    const admin = client.db().admin();
    const { databases } = await admin.listDatabases();
    const out: any = {};
    for (const dbInfo of databases) {
      if (["admin","local","config"].includes(dbInfo.name)) continue;
      const d = client.db(dbInfo.name);
      const cols = await d.listCollections().toArray();
      out[dbInfo.name] = {};
      for (const c of cols) out[dbInfo.name][c.name] = await d.collection(c.name).countDocuments();
    }
    await client.close();
    return res.json({ dbName, databases: out });
  } catch (e: any) {
    return res.status(500).json({ error: e.message });
  }
});

app.post("/debug/seed", async (req, res) => {
  if (req.headers["x-debug"] !== "aramko-debug") return res.status(404).json({ error: "not_found" });
  try {
    const client = await MongoClient.connect(mongoUri, mongoClientOptions);
    const d = client.db(dbName);
    const listings = d.collection("listings");
    const count = await listings.countDocuments();
    if (count > 0) {
      await client.close();
      return res.json({ skipped: true, existing: count });
    }
    const now = new Date();
    const items = [
      { title: "سيارة فاخرة", category: "Cars", pricePi: 25, description: "مستعملة بحالة ممتازة", country: "السعودية", images: [], status: "active", createdAt: now },
      { title: "سيارة رياضية", category: "Cars", pricePi: 35, description: "موديل حديث", country: "الإمارات", images: [], status: "active", createdAt: now },
      { title: "منزل الأحلام", category: "Real Estate", pricePi: 45, description: "في موقع مميز", country: "مصر", images: [], status: "active", createdAt: now },
      { title: "شقة بإطلالة", category: "Real Estate", pricePi: 30, description: "قريبة من الخدمات", country: "الأردن", images: [], status: "active", createdAt: now },
      { title: "سماعات بلوتوث", category: "Other Products", pricePi: 8.5, description: "جودة عالية", country: "الإمارات", images: [], status: "active", createdAt: now },
      { title: "ساعة ذكية", category: "Other Products", pricePi: 15, description: "بتقنيات متطورة", country: "الأردن", images: [], status: "active", createdAt: now },
      { title: "حفارة معدات", category: "Heavy Equipment", pricePi: 60, description: "حالة جيدة جداً", country: "السعودية", images: [], status: "active", createdAt: now },
      { title: "جرار زراعي", category: "Heavy Equipment", pricePi: 50, description: "يعمل بكفاءة", country: "مصر", images: [], status: "active", createdAt: now },
      { title: "قطع غيار سيارة", category: "Spare Parts", pricePi: 12, description: "أصلية", country: "العراق", images: [], status: "active", createdAt: now },
      { title: "إطارات جديدة", category: "Spare Parts", pricePi: 18, description: "مقاسات متنوعة", country: "تركيا", images: [], status: "active", createdAt: now },
      { title: "طقم سيراميك", category: "Ceramics", pricePi: 20, description: "تصاميم فاخرة", country: "المغرب", images: [], status: "active", createdAt: now },
      { title: "أرضية سيراميك", category: "Ceramics", pricePi: 14, description: "مقاومة للماء", country: "اليمن", images: [], status: "active", createdAt: now },
      { title: "مواد بناء متكاملة", category: "Building Materials", pricePi: 22, description: "جملة ومفرق", country: "السعودية", images: [], status: "active", createdAt: now },
      { title: "أسمنت وحديد", category: "Building Materials", pricePi: 28, description: "بأسعار منافسة", country: "مصر", images: [], status: "active", createdAt: now },
      { title: "هاتف ذكي", category: "Other Products", pricePi: 16, description: "ذاكرة كبيرة", country: "الكويت", images: [], status: "active", createdAt: now },
      { title: "لابتوب احترافي", category: "Other Products", pricePi: 32, description: "للأعمال والدراسة", country: "قطر", images: [], status: "active", createdAt: now },
      { title: "دراجة هوائية", category: "Other Products", pricePi: 9, description: "خفيفة ومتينة", country: "الأردن", images: [], status: "active", createdAt: now },
      { title: "طائرة درون", category: "Other Products", pricePi: 40, description: "تصوير جوي 4K", country: "الإمارات", images: [], status: "active", createdAt: now }
    ];
    await listings.insertMany(items);
    await client.close();
    return res.json({ inserted: items.length });
  } catch (e: any) {
    return res.status(500).json({ error: e.message });
  }
});

// III. Boot up the app:

process.on("unhandledRejection", (reason: any) => {
  console.error("UNHANDLED REJECTION:", reason?.message || reason);
});

process.on("uncaughtException", (err: any) => {
  console.error("UNCAUGHT EXCEPTION:", err?.message || err);
});

const start = async () => {
  try {
    const client = await MongoClient.connect(mongoUri, mongoClientOptions);
    const db = client.db(dbName);
    app.locals.orderCollection = db.collection("orders");
    app.locals.listingCollection = db.collection("listings");
    app.locals.userCollection = db.collection("users");
    console.log("Connected to MongoDB successfully.");

    app.listen(env.port, "0.0.0.0", () => {
      console.log(`App platform demo app - Backend listening on port ${env.port}!`);
      console.log(`CORS config: configured to respond to a frontend hosted on ${env.frontend_url}`);
    });
  } catch (err) {
    console.error("Connection to MongoDB failed: ", err);
    process.exit(1);
  }
};

start();
