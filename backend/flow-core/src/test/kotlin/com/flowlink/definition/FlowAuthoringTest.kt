package com.flowlink.definition

import com.fasterxml.jackson.databind.ObjectMapper
import com.flowlink.common.error.BadRequestException
import com.flowlink.definition.dto.AuthorFlowRequest
import com.flowlink.folder.FolderService
import com.flowlink.mock.MockDtos
import com.flowlink.mock.MockServerService
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.dao.OptimisticLockingFailureException
import org.springframework.test.context.TestPropertySource
import java.util.UUID

@SpringBootTest
@TestPropertySource(properties = [
    "spring.datasource.url=jdbc:h2:mem:authoring;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE",
    "spring.datasource.driver-class-name=org.h2.Driver",
    "spring.datasource.username=sa",
    "spring.datasource.password=",
    "spring.jpa.hibernate.ddl-auto=create-drop",
])
class FlowAuthoringTest {
    @Autowired lateinit var flows: FlowService
    @Autowired lateinit var mocks: MockServerService
    @Autowired lateinit var folders: FolderService
    private val mapper = ObjectMapper()

    @Test fun createsOneVersionChecksRevisionAndDoesNotSavePreviewsOrRepeatedEdits() {
        val graph = mapper.readTree("""{"nodes":[{"id":"s","type":"start"},{"id":"order","type":"input"},
            {"id":"e","type":"end"}],"edges":[{"from":"s","to":"order"},{"from":"order","to":"e"}]}""")
        val page = mapper.readTree("""{"title":"승인","inputs":[{"nodeId":"order","fields":[
          {"key":"method","type":"radio","options":[{"label":"카드","value":"01"}]}]}]}""")
        val req = AuthorFlowRequest("public", name="결제", graph=graph, page=page)
        val count = flows.list().size
        assertEquals(false, flows.author(req.copy(dryRun=true))["saved"])
        assertThrows<BadRequestException> {
            flows.author(req.copy(page=mapper.readTree("""{"inputs":[{"nodeId":"missing"}]}""")))
        }
        assertEquals(count, flows.list().size)
        val id = flows.author(req)["flowId"] as UUID
        assertEquals(1, flows.listVersions(id).size)
        val edit = AuthorFlowRequest("public", id=id, expectedVersion=1, page=page)
        assertEquals(false, flows.author(edit)["changed"])
        val rename = edit.copy(page=mapper.readTree("""{"title":"카드 결제"}"""))
        assertEquals(false, flows.author(rename.copy(dryRun=true))["saved"])
        assertEquals(2, flows.author(rename)["currentVersion"])
        assertThrows<OptimisticLockingFailureException> { flows.author(edit) }
        assertEquals(2,flows.listVersions(id).size)
        assertEquals("카드 결제",flows.get(id).graph.at("/nodes/0/workScreen/title").asText())
        assertEquals("승인",flows.getVersionGraph(id,1).at("/nodes/0/workScreen/title").asText())
        assertEquals("01",flows.get(id).graph.at("/nodes/1/waitFields/0/options/0/value").asText())
    }

    @Test fun mockFolderIsAtomicPreservedWhenOmittedAndClearedOnlyOnRequest() {
        val root = folders.create("결제", null, "public").id
        val sub = folders.create("승인", root, "public").id
        val spec = mapper.readTree("""{"routes":[{"id":"r","method":"GET","path":"/pay","rules":[{"id":"ok","body":"{}"}]}]}""")
        val req = MockDtos.PlanRequest("demo-approval", "승인", "HTTP", spec, workspaceId="public", folderId=sub, enabled=false)
        assertFalse(mocks.validate(req.copy(clearFolder=true)).valid)
        assertFalse(mocks.validate(req.copy(folderId=UUID.randomUUID())).valid)
        assertTrue(mocks.list("public").isEmpty())
        val created = mocks.upsert(req)
        assertEquals(sub,created.folderId)
        assertEquals(sub,mocks.upsert(req.copy(folderId=null)).folderId)
        assertNull(mocks.upsert(req.copy(folderId=null, clearFolder=true)).folderId)
        assertEquals(root,mocks.upsert(req.copy(folderId=root)).folderId)
        val other = mocks.upsert(req.copy(slug="demo-payment",folderId=root))
        val version = mocks.listVersions(created.id).size
        assertThrows<BadRequestException> { folders.assignMocks(listOf(created.id, UUID.randomUUID()), "public", sub) }
        assertEquals(root, mocks.get(created.id).folderId)
        folders.assignMocks(listOf(created.id, other.id), "public", sub)
        assertEquals(sub, mocks.get(created.id).folderId)
        assertEquals(sub, mocks.get(other.id).folderId)
        assertEquals(sub, mocks.list("public").single { it.id==created.id }.folderId)
        assertEquals(version, mocks.listVersions(created.id).size)
    }
}
