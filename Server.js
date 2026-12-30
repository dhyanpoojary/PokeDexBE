require("dotenv").config();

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

let app = express();
app.use(
  cors({
    origin: "https://pokedex-fe.web.app/",
    credentials: true,
  })
);
app.use(express.json());
app.use(cookieParser());

let httpServer = http.createServer(app);
let io = new Server(httpServer, {
  cors: {
    origin: "https://pokedex-fe.web.app/",
    credentials: true,
  },
});


app.post("/register", (req, res) => {
  req.body.password = bcrypt.hashSync(req.body.password, 10);
  req.body.caughtPokemon = [];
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
    });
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

app.get("/my-pokemon", auth, async (req, res) => {
  try {
    const user = await userCollec.findOne(
      { _id: new ObjectId(req.user.id) },
      { projection: { caughtPokemon: 1, _id: 0 } }
    );
    res.json(user?.caughtPokemon || []);
  } catch (err) {
    res.status(500).json({ message: "Failed to fetch Pokémon" });
  }
});

app.get("/leaderboard", async (req, res) => {
  try {
    const leaders = await userCollec
      .aggregate([
        {
          $project: {
            _id: 0,
            username: 1,
            totalCaught: { $size: { $ifNull: ["$caughtPokemon", []] } },
          },
        },
        { $sort: { totalCaught: -1 } },
        { $limit: 10 },
      ])
      .toArray();
    res.json(leaders);
  } catch (err) {
    res.status(500).json({ message: "Failed to fetch leaderboard" });
  }
});


let SPAWN_INTERVAL = 10* 30 * 1000;
let DESPAWN_TIME = 2 * 60 * 1000;

let activeSpawn = null;
let despawnTimer = null;


function normalizeName(str) {
  return String(str || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

async function spawnWildPokemon() {
  try {
    let randomId = Math.floor(Math.random() * 1025) + 1;
    const response = await fetch(`https://pokeapi.co/api/v2/pokemon/${randomId}`);
    if (!response.ok) return;

    let data = await response.json();
    let isShiny = Math.random() < 0.02; // 2% shiny spawn ka chance hai
    const artwork = data.sprites.other["official-artwork"];
    const sprite = isShiny
      ? artwork.front_shiny || data.sprites.front_shiny
      : artwork.front_default || data.sprites.front_default;

    activeSpawn = {
      id: data.id,
      name: data.name.toLowerCase(),
      sprite,
      isShiny,
      types: data.types.map((t) => t.type.name),
    };

   
    io.emit("pokemon_spawn", {
      sprite: activeSpawn.sprite,
      isShiny: activeSpawn.isShiny,
      spawnedAt: Date.now(),
    });

    await collec.insertOne({
      type: "spawn",
      text: activeSpawn.isShiny
        ? "A shiny wild Pokémon appeared!"
        : "A wild Pokémon appeared!",
      sprite: activeSpawn.sprite,
      isShiny: activeSpawn.isShiny,
      createdAt: new Date(),
    });

    if (despawnTimer) clearTimeout(despawnTimer);
    despawnTimer = setTimeout(async () => {
      if (activeSpawn) {
        const fledName = activeSpawn.name;
        activeSpawn = null;

        const fleeMsg = {
          type: "system",
          text: `The wild ${fledName} fled!`,
          createdAt: new Date(),
        };
        io.emit("pokemon_fled", { name: fledName, message: fleeMsg.text });
        await collec.insertOne(fleeMsg);
      }
    }, DESPAWN_TIME);
  } catch (err) {
    console.error("Spawn error:", err);
  }
}

setInterval(spawnWildPokemon, SPAWN_INTERVAL);


io.on("connection", (socket) => {
  console.log("User connected:", socket.id);

  
  if (activeSpawn) {
    socket.emit("pokemon_spawn", {
      sprite: activeSpawn.sprite,
      isShiny: activeSpawn.isShiny,
    });
  }

  socket.on("getHistory", () => {
    collec
      .find()
      .toArray()
      .then((result) => socket.emit("history", result))
      .catch((err) => console.log(err));
  });

  socket.on("message", async (data) => {
  
    io.emit("message", data);
    collec.insertOne({ ...data, createdAt: new Date() }).catch(console.error);

  
    const userMessage = data.text || data.message || "";
    const senderUsername = data.username || data.sender || "";

    if (
      activeSpawn &&
      senderUsername &&
      normalizeName(userMessage) === normalizeName(activeSpawn.name)
    ) {
      
      let caught = activeSpawn;
      activeSpawn = null;
      if (despawnTimer) clearTimeout(despawnTimer);

      const caughtEntry = {
        pokemonId: caught.id,
        name: caught.name,
        sprite: caught.sprite,
        isShiny: caught.isShiny,
        types: caught.types,
        caughtAt: new Date(),
      };

      try {
        await userCollec.updateOne(
          { username: senderUsername },
          { $push: { caughtPokemon: caughtEntry } }
        );
      } catch (err) {
        console.error("Error saving caught Pokémon:", err);
      }

      const catchMsg = {
        type: "catch",
        winner: senderUsername,
        name: caught.name,
        sprite: caught.sprite,
        isShiny: caught.isShiny,
        text: `${senderUsername} caught a ${
          caught.isShiny ? "SHINY " : ""
        }${caught.name.toUpperCase()}!`,
        createdAt: new Date(),
      };

      io.emit("pokemon_caught", catchMsg);
      await collec.insertOne(catchMsg).catch(console.error);
    }
  });

  socket.on("disconnect", () => {
    console.log("Disconnected:", socket.id);
  });
});

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => console.log(`Server is alive at ${PORT}`));