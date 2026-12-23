require("dotenv").config();
console.log("All JWT-like keys:", Object.keys(process.env).filter(k => k.toUpperCase().includes("JWT") || k.toUpperCase().includes("SECRET")));

let SECRET = process.env.JWT_SECRET;
let { ObjectId } = require("mongodb");
let jwt = require("jsonwebtoken");
let { userCollec, collec } = require("./config/db");
let express = require("express");
let cors = require("cors");
let http = require("http");
let { Server } = require("socket.io");
let bcrypt = require("bcrypt");
let cookieParser = require("cookie-parser");
console.log("JWT_SECRET loaded?", Boolean(SECRET));

let app = express();
app.use(
  cors({
    origin: "https://pokedex-fe.web.app",
    credentials: true,
  })
);
app.use(express.json());
app.use(cookieParser());

let httpServer = http.createServer(app);
let io = new Server(httpServer, {
  cors: {
    origin: "https://pokedex-fe.web.app",
    credentials: true,
  },
});

app.post("/register", (req, res) => {
  req.body.password = bcrypt.hashSync(req.body.password, 10);
  userCollec
    .insertOne(req.body)
    .then(() => {
      res.send("Signup successful");
    })
    .catch((err) => {
      res.status(500).send(err);
    });
});

app.post("/login", (req, res) => {
  let username = req.body.username;
  let password = req.body.password;

  userCollec
    .findOne({ username })
    .then((obj) => {
      if (!obj) {
        return res.status(400).send("User not found");
      }

      let ok = bcrypt.compareSync(password, obj.password);
      if (!ok) {
        return res.status(400).send("Invalid password");
      }

      let token = jwt.sign({ id: obj._id, username }, SECRET, {
        expiresIn: "1h",
      });

      res.cookie("token", token, {
        httpOnly: true,
        sameSite: "none",
        secure: true,
        path: "/",
      });
      res.send("Login successful");
    })
    .catch((err) => {
  console.error("Login error:", err);
  res.status(500).send(err.message);
})
});

app.post("/logout", (req, res) => {
  res.clearCookie("token", {
    httpOnly: true,
    sameSite: "none",
    secure: true,
    path: "/",
  });
  res.send("Logged out");
});

function auth(req, res, next) {
  let token = req.cookies.token;
  if (!token) {
    return res.status(401).send("Not Logged IN");
  }
  jwt.verify(token, SECRET, (err, decoded) => {
    if (err) {
      return res.status(401).send("Invalid Token");
    }
    req.user = decoded;
    next();
  });
}

app.get("/profile", auth, (req, res) => {
  let id = req.user.id;
  let _id = new ObjectId(id);
  userCollec
    .findOne({ _id })
    .then((obj) => {
      if (!obj) {
        return res.status(404).send("User not found");
      }
      delete obj.password;
      res.send(obj);
    })
    .catch((err) => {
      res.status(500).send(err);
    });
});

app.get("/pokemon/:name", async (req, res) => {
  try {
    let name = req.params.name.toLowerCase();
    let response = await fetch(`https://pokeapi.co/api/v2/pokemon/${name}`);

    if (!response.ok) {
      return res.status(404).json({ message: "Pokémon not found" });
    }

    let data = await response.json();

    res.json({
      id: data.id,
      name: data.name,
      sprite:
        data.sprites.other["official-artwork"].front_default ||
        data.sprites.front_default,
      types: data.types.map((t) => t.type.name),
      height: data.height,
      weight: data.weight,
      hp: data.stats.find((s) => s.stat.name === "hp")?.base_stat,
      attack: data.stats.find((s) => s.stat.name === "attack")?.base_stat,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error" });
  }
});

io.on("connection", (socket) => {
  function sendhistory() {
    collec
      .find()
      .toArray()
      .then((result) => {
        socket.emit("history", result);
      })
      .catch((err) => console.log(err));
  }

  console.log("User connected");

  socket.on("getHistory", sendhistory);
  socket.on("message", (data) => {
    io.emit("message", data);
    collec.insertOne(data);
  });

  socket.on("disconnect", () => {
    console.log("Disconnected:", socket.id);
  });
});

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => console.log(`Server is alive at ${PORT}`));