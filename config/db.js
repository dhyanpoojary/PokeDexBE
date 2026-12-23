require("dotenv").config();         
const dns = require("dns");
dns.setServers(["8.8.8.8", "1.1.1.1"]);
let { MongoClient } = require("mongodb");

const url = process.env.MONGO_URL;
let client = new MongoClient(url);

let dbName = "pokedex_app"; 
let db = client.db(dbName);

let userCollec = db.collection("users");
let collec = db.collection("messages");

async function connectDB() {
  try {
    await client.connect();
    console.log("MongoDB connected");
  } catch (err) {
    console.error("MongoDB connection error:", err);
  }
}

connectDB();

module.exports = { userCollec, collec };