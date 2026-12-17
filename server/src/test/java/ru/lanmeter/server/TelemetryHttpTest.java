package ru.lanmeter.server;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;
import ru.lanmeter.server.telemetry.TelemetryStore;
import ru.lanmeter.server.telemetry.Schema;
import javax.sql.DataSource;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "spring.datasource.url=jdbc:h2:mem:telemetry;DB_CLOSE_DELAY=-1", "lanmeter.cleanup-interval-ms=86400000"})
class TelemetryHttpTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String NODE = "33c11f53-c8a1-4dcc-9b57-e5bb3dba32a2";
    private static final String BASE = "/api/v1/nodes/" + NODE;
    @LocalServerPort int port;
    @Autowired JdbcTemplate jdbc;
    @Autowired TelemetryStore store;
    @Autowired MutableClock clock;
    @Autowired DataSource source;
    @TestConfiguration static class TimeConfig {
        @Bean @Primary MutableClock testClock() { return new MutableClock(); }
    }
    static final class MutableClock extends Clock {
        volatile Instant at;
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return at; }
    }
    @BeforeEach void reset() {
        jdbc.update("DELETE FROM measurements"); jdbc.update("DELETE FROM nodes");
        clock.at = Instant.parse("2026-12-18T03:00:00Z");
    }
    private HttpResponse<String> send(String method, String path, String body) throws Exception {
        return send(method, path, body, "application/json");
    }
    private HttpResponse<String> send(String method, String path, String body, String type) throws Exception {
        try (var client = HttpClient.newHttpClient()) {
            return client.send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+path))
                    .header("Content-Type", type).method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body))
                    .build(), HttpResponse.BodyHandlers.ofString());
        }
    }
    private JsonNode json(HttpResponse<String> response, int status) {
        assertEquals(status, response.statusCode(), response.body());
        assertTrue(response.headers().firstValue("content-type").orElse("").startsWith("application/json"));
        return JSON.readTree(response.body());
    }
    private String fixture(String name) throws Exception { return Files.readString(Path.of("../docs/examples/"+name+".json")); }
    private ObjectNode measurement() throws Exception {
        ObjectNode m = (ObjectNode) JSON.readTree(fixture("measurement-linux"));
        m.put("measurementId", UUID.randomUUID().toString()); return m;
    }
    private void register() throws Exception { json(send("PUT", BASE, fixture("node-info")), 200); }
    private String history(String from, String to, int limit) {
        return BASE+"/measurements?from="+from+"&to="+to+"&limit="+limit;
    }
    private void error(HttpResponse<String> response, int status, String code) {
        JsonNode value = json(response,status); assertEquals(code,value.path("code").asString());
        assertEquals(2,value.size()); assertFalse(value.path("message").asString().isBlank());
    }
    @Test void registrationUpdatesAndFreshnessBoundaries() throws Exception {
        var first=json(send("PUT",BASE,fixture("node-info")),200).path("node");
        assertEquals("no_data",first.path("freshness").asString()); assertTrue(first.path("latest").isNull());
        assertTrue(first.path("lastReceivedAt").isNull()); assertEquals("127.0.0.1",first.path("lastSourceAddress").asString());
        String registered=first.path("registeredAt").asString();
        ObjectNode m=measurement(); var receipt=json(send("POST",BASE+"/measurements",m.toString()),201);
        clock.at=clock.at.plusSeconds(30);
        var exact=json(send("GET",BASE,null),200).path("node"); assertEquals("fresh",exact.path("freshness").asString());
        clock.at=clock.at.plusMillis(1);
        ObjectNode info=(ObjectNode)JSON.readTree(fixture("node-info"));info.put("hostname","renamed");
        var updated=json(send("PUT",BASE,info.toString()),200).path("node");
        assertEquals(registered,updated.path("registeredAt").asString());assertEquals("renamed",updated.path("info").path("hostname").asString());
        assertEquals("stale",updated.path("freshness").asString());
        var repeat=json(send("POST",BASE+"/measurements",m.toString()),200);assertEquals(receipt,repeat);
        var state=json(send("GET",BASE,null),200).path("node");assertEquals("stale",state.path("freshness").asString());
        assertEquals(receipt.path("receivedAt"),state.path("lastReceivedAt"));
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM measurements",Integer.class));
    }
    @Test void realLinuxAndPartialWindowsPayloadsAndNullVersusEmpty() throws Exception {
        register();
        for(String line:Files.readAllLines(Path.of("../docs/validation/stage2/linux-received.jsonl"))) {
            JsonNode record=JSON.readTree(line);if(record.path("method").asString().equals("POST"))
                json(send("POST",BASE+"/measurements",record.path("payload").toString()),201);
        }
        json(send("POST",BASE+"/measurements",fixture("measurement-windows-partial")),201);
        ObjectNode unavailable=measurement();unavailable.putNull("filesystems");
        ObjectNode memory=(ObjectNode)unavailable.get("memory");memory.putNull("totalBytes");memory.putNull("availableBytes");memory.putNull("freeBytes");
        ((ObjectNode)unavailable.get("cpu")).putNull("usagePercent");
        clock.at=clock.at.plusSeconds(1);json(send("POST",BASE+"/measurements",unavailable.toString()),201);
        var unknown=json(send("GET",BASE,null),200).path("node").path("latest").path("measurement");
        assertTrue(unknown.path("filesystems").isNull());assertTrue(unknown.path("memory").path("freeBytes").isNull());
        ObjectNode empty=measurement();empty.putArray("filesystems");clock.at=clock.at.plusSeconds(1);
        json(send("POST",BASE+"/measurements",empty.toString()),201);
        var emptyFilesystems=json(send("GET",BASE,null),200).path("node").path("latest").path("measurement").path("filesystems");
        assertTrue(emptyFilesystems.isArray());assertEquals(0,emptyFilesystems.size());
    }
    @Test void semanticDuplicateAndConflictIncludeFilesystemOrder() throws Exception {
        register();ObjectNode m=measurement();var first=json(send("POST",BASE+"/measurements",m.toString()),201);
        String reordered="{\"filesystems\":"+m.get("filesystems")+",\"memory\":"+m.get("memory")+",\"cpu\":"+m.get("cpu")+
                ",\"measuredAt\":\""+m.get("measuredAt").asString()+"\",\"measurementId\":\""+m.get("measurementId").asString()+"\"}";
        assertEquals(first,json(send("POST",BASE+"/measurements",reordered),200));
        ObjectNode number=m.deepCopy();((ObjectNode)number.get("cpu")).put("usagePercent",new java.math.BigDecimal(m.get("cpu").get("usagePercent").asString()+"0"));
        // Numeric representations such as 12.50 and 12.5 denote the same typed field.
        assertEquals(first,json(send("POST",BASE+"/measurements",number.toString()),200));
        ObjectNode changed=m.deepCopy();((ObjectNode)changed.get("memory")).put("availableBytes",0);
        error(send("POST",BASE+"/measurements",changed.toString()),409,"MEASUREMENT_CONFLICT");
        var array=(tools.jackson.databind.node.ArrayNode)m.get("filesystems");
        ObjectNode extra=(ObjectNode)array.get(0).deepCopy();extra.put("mountPoint","/other");array.add(extra);
        error(send("POST",BASE+"/measurements",m.toString()),409,"MEASUREMENT_CONFLICT");
        ObjectNode ordered=measurement();var fs=(tools.jackson.databind.node.ArrayNode)ordered.get("filesystems");fs.add(extra);
        json(send("POST",BASE+"/measurements",ordered.toString()),201);JsonNode a=fs.get(0);JsonNode b=fs.get(1);fs.set(0,b);fs.set(1,a);
        error(send("POST",BASE+"/measurements",ordered.toString()),409,"MEASUREMENT_CONFLICT");
    }
    @Test void concurrentIdenticalRequestsCommitOnce() throws Exception {
        register();String m=measurement().toString();
        try(var pool=Executors.newFixedThreadPool(8)) {
            var jobs=new ArrayList<java.util.concurrent.Callable<HttpResponse<String>>>();
            for(int i=0;i<8;i++)jobs.add(()->send("POST",BASE+"/measurements",m));
            var responses=pool.invokeAll(jobs);int created=0;String at=null;
            for(var response:responses){var r=response.get();if(r.statusCode()==201)created++;else assertEquals(200,r.statusCode(),r.body());
                String received=JSON.readTree(r.body()).path("receivedAt").asString();if(at==null)at=received;else assertEquals(at,received);}
            assertEquals(1,created);
        }
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM measurements",Integer.class));
    }
    @Test void invalidBodiesAndHttpErrors() throws Exception {
        error(send("GET",BASE,null),404,"NODE_NOT_FOUND");
        error(send("POST",BASE+"/measurements",measurement().toString()),404,"NODE_NOT_FOUND");
        error(send("PUT","/api/v1/nodes/invalid",fixture("node-info")),400,"BAD_REQUEST");
        register();
        List<ObjectNode> invalid=new ArrayList<>();
        ObjectNode v=measurement();v.remove("memory");invalid.add(v);
        v=measurement();v.put("extra",1);invalid.add(v);
        v=measurement();((ObjectNode)v.get("cpu")).put("usagePercent",101);invalid.add(v);
        v=measurement();((ObjectNode)v.get("cpu")).put("sampleDurationMs","5000");invalid.add(v);
        v=measurement();((ObjectNode)v.get("memory")).put("freeBytes",-1);invalid.add(v);
        v=measurement();((ObjectNode)v.get("memory")).put("totalBytes",0);invalid.add(v);
        v=measurement();((ObjectNode)v.get("memory")).put("availableBytes",9007199254740992L);invalid.add(v);
        v=measurement();((ObjectNode)v.get("memory")).put("availableBytes",9007199254740991L);invalid.add(v);
        v=measurement();v.put("measuredAt","2026-12-18T03:00:00+00:00");invalid.add(v);
        v=measurement();v.put("measuredAt","2026-02-30T00:00:00Z");invalid.add(v);
        v=measurement();v.put("measuredAt","2026-12-18T03:00:00.0001Z");invalid.add(v);
        v=measurement();((tools.jackson.databind.node.ArrayNode)v.get("filesystems")).add(v.get("filesystems").get(0));invalid.add(v);
        v=measurement();((ObjectNode)v.get("filesystems").get(0)).put("availableBytes",400000000000L);invalid.add(v);
        v=measurement();((ObjectNode)v.get("filesystems").get(0)).put("freeBytes",900000000000L);invalid.add(v);
        v=measurement();((ObjectNode)v.get("filesystems").get(0)).put("totalBytes",0);invalid.add(v);
        for(ObjectNode bad:invalid)error(send("POST",BASE+"/measurements",bad.toString()),400,"BAD_REQUEST");
        for(String bad:List.of("null","{} {}","{","{\"cpu\":NaN}","{\"cpu\":1,\"cpu\":2}"))
            error(send("POST",BASE+"/measurements",bad),400,"BAD_REQUEST");
        error(send("POST",BASE+"/measurements",measurement().toString(),"text/plain"),415,"UNSUPPORTED_MEDIA_TYPE");
        error(send("POST",BASE+"/measurements"," ".repeat(262145)),413,"PAYLOAD_TOO_LARGE");
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM measurements",Integer.class));
    }
    @Test void historyKeysetPaginationFiltersAndLimits() throws Exception {
        register();String from="2026-12-18T03:00:00Z",to="2026-12-18T03:00:02Z";
        var empty=json(send("GET",history(from,to,2),null),200);assertTrue(empty.path("nextCursor").isNull());
        List<String> ids=new ArrayList<>();
        for(int i=0;i<4;i++){ObjectNode m=measurement();ids.add(m.path("measurementId").asString());json(send("POST",BASE+"/measurements",m.toString()),201);}
        ids.sort(String::compareTo);
        var first=json(send("GET",history(from,to,2),null),200);assertEquals(2,first.path("items").size());
        assertEquals(ids.get(0),first.path("items").get(0).path("measurement").path("measurementId").asString());
        String cursor=URLEncoder.encode(first.path("nextCursor").asString(),StandardCharsets.UTF_8);
        var second=json(send("GET",history(from,to,2)+"&cursor="+cursor,null),200);
        assertEquals(ids.get(2),second.path("items").get(0).path("measurement").path("measurementId").asString());assertTrue(second.path("nextCursor").isNull());
        error(send("GET",history(from,to,3)+"&cursor="+cursor,null),400,"BAD_REQUEST");
        error(send("GET",history(from,to,2)+"&cursor=garbage",null),400,"BAD_REQUEST");
        for(String path:List.of(BASE+"/measurements",history(to,from,1),history(from,"2026-12-19T03:00:00.001Z",1),history(from,to,0),history(from,to,1001),history(from,to,1)+"&cursor="))
            error(send("GET",path,null),400,"BAD_REQUEST");
        assertEquals(0,json(send("GET",history("2026-12-18T02:59:59Z",from,1000),null),200).path("items").size());
        assertEquals(ids.getLast(),json(send("GET",BASE,null),200).path("node").path("latest").path("measurement").path("measurementId").asString());
    }
    @Test void retentionKeepsLastOldMeasurementAndCascadesVolumes() throws Exception {
        register();ObjectNode old=measurement();json(send("POST",BASE+"/measurements",old.toString()),201);
        clock.at=clock.at.plusSeconds(1);ObjectNode latest=measurement();json(send("POST",BASE+"/measurements",latest.toString()),201);
        clock.at=clock.at.plusSeconds(7*86400);assertEquals(1,store.cleanup());
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM measurements",Integer.class));
        assertEquals(latest.path("filesystems").size(),jdbc.queryForObject("SELECT COUNT(*) FROM filesystem_measurements",Integer.class));
        clock.at=clock.at.plusSeconds(86400);assertEquals(0,store.cleanup());
        var state=json(send("GET",BASE,null),200).path("node");assertEquals("stale",state.path("freshness").asString());
        assertEquals(latest.path("measurementId"),state.path("latest").path("measurement").path("measurementId"));
        new Schema(source,jdbc);assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM measurements",Integer.class));
    }
    @Test void databaseFailureRollsBackMeasurementAndAllVolumes() throws Exception {
        register();ObjectNode m=measurement();
        ObjectNode bad=(ObjectNode)m.path("filesystems").get(0).deepCopy();bad.put("mountPoint","/simulate-db-failure");
        ((tools.jackson.databind.node.ArrayNode)m.get("filesystems")).add(bad);
        jdbc.execute("ALTER TABLE filesystem_measurements ADD CONSTRAINT injected_failure CHECK(mount_point <> '/simulate-db-failure')");
        try {
            error(send("POST",BASE+"/measurements",m.toString()),500,"INTERNAL_ERROR");
            assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM measurements",Integer.class));
            assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM filesystem_measurements",Integer.class));
            assertEquals("no_data",json(send("GET",BASE,null),200).path("node").path("freshness").asString());
        } finally { jdbc.execute("ALTER TABLE filesystem_measurements DROP CONSTRAINT injected_failure"); }
    }
    @Test void chunkedLimitUtf8AndExactMaximumBody() throws Exception {
        register();
        try(var client=HttpClient.newHttpClient()) {
            for(byte[] body:List.of(" ".repeat(262145).getBytes(StandardCharsets.UTF_8),new byte[]{(byte)0xc3,0x28})) {
                var r=client.send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+BASE+"/measurements"))
                        .version(HttpClient.Version.HTTP_1_1).header("Content-Type","application/json")
                        .POST(HttpRequest.BodyPublishers.ofInputStream(()->new java.io.ByteArrayInputStream(body))).build(),HttpResponse.BodyHandlers.ofString());
                error(r,body.length>262144?413:400,body.length>262144?"PAYLOAD_TOO_LARGE":"BAD_REQUEST");
            }
        }
        String m=measurement().toString();
        json(send("POST",BASE+"/measurements",m+" ".repeat(262144-m.getBytes(StandardCharsets.UTF_8).length)),201);
    }
    @Test void unicodeLengthsAndStrictInfoTypes() throws Exception {
        ObjectNode info=(ObjectNode)JSON.readTree(fixture("node-info"));
        info.put("hostname","😀".repeat(255));
        json(send("PUT",BASE,info.toString()),200);
        info.put("hostname","a".repeat(256));error(send("PUT",BASE,info.toString()),400,"BAD_REQUEST");
        info.put("hostname","ok");info.put("logicalCpuCount",true);error(send("PUT",BASE,info.toString()),400,"BAD_REQUEST");
        info.putNull("logicalCpuCount");info.putNull("osVersion");json(send("PUT",BASE,info.toString()),200);
        info.put("os","macos");error(send("PUT",BASE,info.toString()),400,"BAD_REQUEST");
    }
    @Test void listOrderHistoryClockAndCursorBinding() throws Exception {
        register();String other="00000000-0000-4000-8000-000000000001";
        json(send("PUT","/api/v1/nodes/"+other,fixture("node-info")),200);
        var list=json(send("GET","/api/v1/nodes",null),200).path("items");
        assertEquals(other,list.get(0).path("nodeId").asString());assertEquals(NODE,list.get(1).path("nodeId").asString());
        for(int i=0;i<3;i++){ObjectNode m=measurement();m.put("measuredAt","2020-01-01T00:00:00Z");json(send("POST",BASE+"/measurements",m.toString()),201);clock.at=clock.at.plusSeconds(1);}
        var history=json(send("GET",history("2026-12-18T03:00:00Z","2026-12-18T03:00:02Z",10),null),200);
        assertEquals(2,history.path("items").size());
        assertTrue(history.path("items").get(0).path("receivedAt").asString().compareTo(history.path("items").get(1).path("receivedAt").asString())<0);
        String path=history("2026-12-18T03:00:00Z","2026-12-19T03:00:00Z",1);
        String cursor=json(send("GET",path,null),200).path("nextCursor").asString();
        error(send("GET",path.replace(NODE,other)+"&cursor="+cursor,null),400,"BAD_REQUEST");
        error(send("GET",path+"&cursor="+"x".repeat(2049),null),400,"BAD_REQUEST");
    }
    @Test void retentionBoundaryAndMultipleNodes() throws Exception {
        register();String other="00000000-0000-4000-8000-000000000001";String otherPath="/api/v1/nodes/"+other;
        json(send("PUT",otherPath,fixture("node-info")),200);
        for(int i=0;i<3;i++){json(send("POST",BASE+"/measurements",measurement().toString()),201);json(send("POST",otherPath+"/measurements",measurement().toString()),201);}
        clock.at=clock.at.plusSeconds(7*86400);assertEquals(0,store.cleanup());
        clock.at=clock.at.plusMillis(1);assertEquals(4,store.cleanup());
        assertEquals(2,jdbc.queryForObject("SELECT COUNT(*) FROM measurements",Integer.class));
        assertEquals(2,jdbc.queryForObject("SELECT COUNT(*) FROM filesystem_measurements",Integer.class));
        assertEquals("stale",json(send("GET",otherPath,null),200).path("node").path("freshness").asString());
    }

}
